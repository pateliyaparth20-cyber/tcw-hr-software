import {randomUUID} from 'node:crypto';
import {ConflictException,NotFoundException,ServiceUnavailableException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import type {Database} from '../../../packages/database';
import {digest} from '../../../packages/auth';
import {recurringTrialAutoPayPrice} from './trial-autopay-pricing';
import {audit,tenant,type Context} from './context';
import {assertFreshTrialOwner,readTrialOnboarding,readTrialBill,requireTrialOwner} from './trial-onboarding';

const authorizationAmount=200,trialSeconds=72*60*60,checkoutSeconds=15*60;
// Do not wire the generic gateway here. Neither a subscription add-on nor a
// normal one-time order is proof of the total UPI authorization debit.
const liveReadiness={
  status:'BLOCKED' as const,
  code:'RAZORPAY_TRIAL_CONTRACT_UNVERIFIED' as const,
  requiredAuthorizationAmount:authorizationAmount,
  currency:'INR' as const,
  minimumRecurringDelayHours:trialSeconds/3600,
  alternateCheckoutAllowed:false,
  blockers:[
    'EXACT_UPI_AUTHORIZATION_TOTAL_UNVERIFIED',
    'MERCHANT_UPI_CAPABILITY_UNVERIFIED',
    'PROVIDER_FIRST_RECURRING_CHARGE_WINDOW_UNVERIFIED',
    'MANDATE_CANCELLATION_AND_NO_FURTHER_DEBITS_UNVERIFIED',
  ] as const,
};
const liveUnavailableMessage='Exact ₹2 UPI setup has not been verified in Razorpay Test Mode. This checkout will not charge you or switch to another payment method.';
const paymentId=z.string().regex(/^pay_[a-zA-Z0-9]{6,60}$/);
const subscriptionId=z.string().regex(/^sub_[a-zA-Z0-9]{6,60}$/);
const invoiceId=z.string().regex(/^inv_[a-zA-Z0-9]{6,60}$/);
const signature=z.string().regex(/^[a-f0-9]{64}$/);
const draft=z.object({
  requestKey:z.string().uuid(),plan:z.enum(['STARTER','GROWTH','ENTERPRISE']),cycle:z.enum(['MONTHLY','YEARLY']),
  recurringAmount:z.number().int().positive(),expiresAt:z.number().int(),firstChargeAt:z.number().int(),
});
const ready=draft.extend({state:z.literal('READY'),providerPlanId:z.string().regex(/^plan_[a-zA-Z0-9]{6,60}$/),
  subscriptionId,keyId:z.string().regex(/^rzp_test_[a-zA-Z0-9]{6,60}$/)});
const storedSchema=z.discriminatedUnion('state',[
  draft.extend({state:z.literal('CREATING')}),
  ready,
  ready.extend({state:z.literal('VERIFIED'),paymentId,callbackHash:z.string(),verifiedAt:z.number().int(),authorizedAt:z.number().int()}),
]);
const actionSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('CREATE'),requestKey:z.string().uuid(),consent:z.literal(true),expectedRecurringAmount:z.number().int().positive()}).strict(),
  z.object({action:z.literal('VERIFY'),paymentId,subscriptionId,signature}).strict(),
]);
type Draft=z.infer<typeof draft>;
type Ready=z.infer<typeof ready>;
type Stored=z.infer<typeof storedSchema>;
type Callback=Extract<z.infer<typeof actionSchema>,{action:'VERIFY'}>;
type ProviderRequest={mode:'SIMULATED_TEST';tenantId:string;ownerId:string;method:'upi';currency:'INR';authorizationAmount:200}&Draft;

/** Test seam only. No adapter invoking Razorpay, merchant keys or network is wired. */
export interface SimulatedTrialAutoPayProvider{
  mode:'SIMULATED_TEST';
  create(input:ProviderRequest):Promise<ProviderRequest&{providerPlanId:string;subscriptionId:string;keyId:string;totalAuthorizationAmount:number}>;
  verify(input:ProviderRequest&{providerPlanId:string;callback:Callback}):Promise<{
    mode:'SIMULATED_TEST';signatureVerified:boolean;tenantId:string;requestKey:string;
    providerPlanId:string;subscriptionId:string;mandateStatus:string;firstChargeAt:number;paidCount:number;recurringAmount:number;cycle:Draft['cycle'];
    paymentId:string;paymentInvoiceId:string;subscriptionInvoiceId:string;invoicePaymentId:string;invoiceSubscriptionId:string;
    captured:boolean;method:string;currency:string;amount:number;amountRefunded:number;authorizedAt:number;
  }>;
}

function object(value:unknown){return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};}
function stored(profile:unknown):Stored|undefined{
  const raw=object(profile).trialAutoPaySandbox;
  if(raw===undefined)return;
  const parsed=storedSchema.safeParse(raw);
  if(!parsed.success)throw new ConflictException('This test setup needs reconciliation. No new checkout was started.');
  return parsed.data;
}
function checkout(row:Ready){
  return {simulation:true,keyId:row.keyId,subscriptionId:row.subscriptionId,authorizationAmount,currency:'INR',
    recurringAmount:row.recurringAmount,expiresAt:new Date(row.expiresAt*1000).toISOString(),firstChargeAt:new Date(row.firstChargeAt*1000).toISOString()};
}
function ledger(profile:unknown,value:Stored){
  return {...object(profile),trialAutoPaySandbox:value} as Prisma.InputJsonObject;
}
function matchesDraft(a:Draft,b:Draft){return a.requestKey===b.requestKey&&a.plan===b.plan&&a.cycle===b.cycle&&
  a.recurringAmount===b.recurringAmount&&a.expiresAt===b.expiresAt&&a.firstChargeAt===b.firstChargeAt;}

export class TrialAutoPaySandbox{
  constructor(private db:Database,private readonly provider?:SimulatedTrialAutoPayProvider,private readonly clock=()=>Date.now()){}
  requested(){
    return ['test','development'].includes(process.env.NODE_ENV??'')&&process.env.TRIAL_AUTOPAY_SANDBOX==='true';
  }
  private available(){return this.requested()&&this.provider?.mode==='SIMULATED_TEST';}
  async status(ctx:Context){
    requireTrialOwner(ctx,ctx.companyProfile);
    const trialOnboarding=readTrialOnboarding(ctx.companyProfile);
    if(!trialOnboarding)throw new NotFoundException('Trial setup is not required for this workspace.');
    const common={simulation:true,trialOnboarding,liveReadiness};
    if(!this.available()||trialOnboarding.state!=='SETUP_AUTOPAY')
      return {...common,available:false,reason:'TEST_MODE_NOT_VERIFIED'};
    const attempt=stored(ctx.companyProfile);
    if(attempt&&(attempt.state!=='READY'||attempt.expiresAt<Math.floor(this.clock()/1000)))
      return {...common,available:false,reason:'RECONCILIATION_REQUIRED'};
    const recurringAmount=attempt?.recurringAmount??await recurringTrialAutoPayPrice(this.db,trialOnboarding.selectedPlan,trialOnboarding.cycle);
    if(recurringAmount===null)return {...common,available:false,reason:'UPI_AMOUNT_NOT_AVAILABLE'};
    return {...common,available:true,reason:null,recurringAmount,authorizationAmount,currency:'INR'};
  }
  async update(ctx:Context,body:unknown){
    const tenantId=tenant(ctx),input=actionSchema.parse(body),provider=this.provider;
    if(!this.available()||!provider)throw new ServiceUnavailableException(liveUnavailableMessage);
    const now=()=>Math.floor(this.clock()/1000);
    const lock=async<T>(run:(tx:Prisma.TransactionClient,company:{profile:Prisma.JsonValue;currency:string})=>Promise<T>)=>this.db.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM tenants WHERE id=${tenantId}::uuid FOR UPDATE`;
      const company=await tx.tenant.findUnique({where:{id:tenantId},select:{profile:true,currency:true}});
      if(!company)throw new NotFoundException('Workspace not found.');
      await assertFreshTrialOwner(tx,ctx,tenantId,company.profile);
      return run(tx,company);
    });
    const request=(value:Draft):ProviderRequest=>({...draft.parse(value),mode:'SIMULATED_TEST',tenantId,ownerId:ctx.user.id,
      method:'upi',currency:'INR',authorizationAmount});
    if(input.action==='CREATE'){
      const reservation=await lock(async(tx,company)=>{
        const trialOnboarding=readTrialOnboarding(company.profile);
        if(trialOnboarding?.state!=='SETUP_AUTOPAY'||company.currency!=='INR')throw new ConflictException('Choose an INR plan before opening test AutoPay.');
        const existing=stored(company.profile);
        if(existing){
          if(existing.state==='READY'&&existing.requestKey===input.requestKey&&existing.recurringAmount===input.expectedRecurringAmount&&existing.expiresAt>=now())
            return {kind:'RESUME',trialOnboarding,checkout:checkout(existing)} as const;
          throw new ConflictException('An AutoPay test checkout already exists or needs reconciliation. No duplicate checkout was started.');
        }
        const recurringAmount=await recurringTrialAutoPayPrice(tx,trialOnboarding.selectedPlan,trialOnboarding.cycle);
        if(recurringAmount===null||recurringAmount!==input.expectedRecurringAmount)
          throw new ConflictException('The recurring amount changed or is unavailable. Refresh the disclosed price before consenting.');
        const expiresAt=now()+checkoutSeconds;
        const value={state:'CREATING',requestKey:input.requestKey,plan:trialOnboarding.selectedPlan,cycle:trialOnboarding.cycle,recurringAmount,
          expiresAt,firstChargeAt:expiresAt+trialSeconds} satisfies Stored;
        await tx.tenant.update({where:{id:tenantId},data:{profile:ledger(company.profile,value)}});
        return {kind:'NEW',trialOnboarding,value} as const;
      });
      if(reservation.kind==='RESUME')return {trialOnboarding:reservation.trialOnboarding,checkout:reservation.checkout};
      // Since the reservation is committed first, a timeout never authorizes a second create.
      const expected=request(reservation.value),proof=await provider.create(expected);
      if(!matchesDraft(expected,proof)||proof.mode!=='SIMULATED_TEST'||proof.tenantId!==tenantId||proof.ownerId!==ctx.user.id||
        proof.method!=='upi'||proof.currency!=='INR'||proof.authorizationAmount!==authorizationAmount||proof.totalAuthorizationAmount!==authorizationAmount)
        throw new ServiceUnavailableException('The simulated setup does not guarantee exactly ₹2. Nothing was authorized.');
      const row=ready.parse({...reservation.value,state:'READY',keyId:proof.keyId,providerPlanId:proof.providerPlanId,subscriptionId:proof.subscriptionId});
      return lock(async(tx,company)=>{
        const state=stored(company.profile),progress=readTrialOnboarding(company.profile);
        if(state?.state!=='CREATING'||!matchesDraft(state,row)||progress?.state!=='SETUP_AUTOPAY'||
           progress.selectedPlan!==row.plan||progress.cycle!==row.cycle||row.expiresAt<now())
          throw new ConflictException('The AutoPay test checkout is no longer valid.');
        await tx.tenant.update({where:{id:tenantId},data:{profile:ledger(company.profile,row)}});
        return {trialOnboarding:progress,checkout:checkout(row)};
      });
    }

    const callbackHash=digest(input.subscriptionId+':'+input.paymentId+':'+input.signature);
    const candidate=await lock(async(_tx,company)=>{
      const state=stored(company.profile),progress=readTrialOnboarding(company.profile);
      const trialBill=readTrialBill(company.profile);
      if(state?.state==='VERIFIED'&&state.callbackHash===callbackHash&&trialBill&&
         (progress?.state==='TRIAL_BILL'||progress?.state==='WELCOME'||progress?.state==='COMPLETE'))
        return {done:true,trialOnboarding:progress,trialBill} as const;
      if(state?.state!=='READY'||progress?.state!=='SETUP_AUTOPAY'||progress.selectedPlan!==state.plan||progress.cycle!==state.cycle||
         company.currency!=='INR'||state.subscriptionId!==input.subscriptionId||state.expiresAt<now())
        throw new ConflictException('No matching, unexpired AutoPay test checkout is ready.');
      return {done:false,state} as const;
    });
    if(candidate.done)return {trialOnboarding:candidate.trialOnboarding,trialBill:candidate.trialBill};
    const value=candidate.state;
    const proof=await provider.verify({...request(value),providerPlanId:value.providerPlanId,callback:input});
    if(proof.mode!=='SIMULATED_TEST'||proof.signatureVerified!==true||proof.tenantId!==tenantId||proof.requestKey!==value.requestKey||
       proof.providerPlanId!==value.providerPlanId||proof.subscriptionId!==value.subscriptionId||proof.paymentId!==input.paymentId||
       proof.recurringAmount!==value.recurringAmount||proof.cycle!==value.cycle||
       !invoiceId.safeParse(proof.paymentInvoiceId).success||proof.paymentInvoiceId!==proof.subscriptionInvoiceId||
       proof.invoicePaymentId!==proof.paymentId||proof.invoiceSubscriptionId!==proof.subscriptionId||
       !['authenticated','active'].includes(proof.mandateStatus)||proof.paidCount!==0||proof.captured!==true||
       proof.method!=='upi'||proof.currency!=='INR'||proof.amount!==authorizationAmount||proof.amountRefunded!==0||
       !Number.isSafeInteger(proof.authorizedAt)||proof.authorizedAt>now()||proof.authorizedAt>value.expiresAt||
       proof.authorizedAt<value.expiresAt-checkoutSeconds||proof.firstChargeAt!==value.firstChargeAt||
       proof.firstChargeAt<proof.authorizedAt+trialSeconds)
      throw new ConflictException('Exactly ₹2 and an authorized UPI mandate could not be verified. The workspace remains locked.');
    return lock(async(tx,company)=>{
      const state=stored(company.profile),progress=readTrialOnboarding(company.profile);
      const existingBill=readTrialBill(company.profile);
      if(state?.state==='VERIFIED'&&state.callbackHash===callbackHash&&existingBill&&
         (progress?.state==='TRIAL_BILL'||progress?.state==='WELCOME'||progress?.state==='COMPLETE'))
        return {trialOnboarding:progress,trialBill:existingBill};
      if(state?.state!=='READY'||!matchesDraft(state,value)||state.subscriptionId!==value.subscriptionId||
         progress?.state!=='SETUP_AUTOPAY'||progress.selectedPlan!==value.plan||progress.cycle!==value.cycle||value.expiresAt<now())
        throw new ConflictException('This AutoPay test checkout changed or expired.');
      const trialOnboarding={...progress,state:'TRIAL_BILL' as const};
      const result={...value,state:'VERIFIED',paymentId:input.paymentId,callbackHash,verifiedAt:now(),authorizedAt:proof.authorizedAt} satisfies Stored;
      const trialBill={reference:'TRIAL-'+randomUUID().toUpperCase(),amount:0,currency:'INR' as const,
        issuedAt:new Date(result.verifiedAt*1000).toISOString(),authorizedAt:new Date(result.authorizedAt*1000).toISOString(),authorizationAmount,
        firstChargeAt:new Date(result.firstChargeAt*1000).toISOString(),simulation:true as const};
      await tx.tenant.update({where:{id:tenantId},data:{profile:{...ledger(company.profile,result),trialOnboarding,trialBillSandbox:trialBill}}});
      await audit(tx,ctx,'TRIAL_AUTOPAY_SIMULATION_VERIFIED','company',tenantId,progress,trialOnboarding);
      return {trialOnboarding,trialBill};
    });
  }
}
