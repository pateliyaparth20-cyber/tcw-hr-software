import {randomUUID} from 'node:crypto';
import {ConflictException,ForbiddenException,NotFoundException,ServiceUnavailableException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import type {Database} from '../../../packages/database';
import {audit,tenant,type Context} from './context';
import {recurringTrialAutoPayPrice} from './trial-autopay-pricing';
import {assertFreshTrialOwner,readTrialBill,readTrialOnboarding,requireTrialOwner} from './trial-onboarding';
import {trialRazorpayRegistration,type TrialRegistrationTransport} from './trial-razorpay-registration';

const channel='RAZORPAY_REGISTRATION_LINK' as const;
const authorizationAmount=200 as const;
const id=(prefix:string)=>z.string().regex(new RegExp('^'+prefix+'_[a-zA-Z0-9]{6,64}$'));
const plan=z.enum(['STARTER','GROWTH','ENTERPRISE']),cycle=z.enum(['MONTHLY','YEARLY']);
const cmd=z.discriminatedUnion('action',[
 z.object({action:z.literal('CREATE'),requestKey:z.string().uuid(),consent:z.literal(true),expectedRecurringAmount:z.number().int().positive()}).strict(),
 z.object({action:z.literal('VERIFY')}).strict(),
]);
const draft=z.object({requestKey:z.string().uuid(),plan,cycle,recurringAmount:z.number().int().positive()});
const proof=z.object({mode:z.literal('TEST'),revision:z.string(),reference:z.string(),invoiceId:id('inv'),orderId:id('order'),customerId:id('cust'),
 expiresAt:z.number().int(),requestedAt:z.number().int(),mandateExpiresAt:z.number().int(),recurringPaise:z.number().int().positive(),cycle});
// No host URL or mandate token is ever written to the tenant profile or returned on /auth/me.
const row=z.discriminatedUnion('state',[
 draft.extend({state:z.literal('CREATING')}),
 draft.extend({state:z.literal('READY'),registration:proof}),
 draft.extend({state:z.literal('VERIFIED'),registration:proof,paymentId:id('pay')}),
]);
type RecordRow=z.infer<typeof row>;
type Profile={profile:Prisma.JsonValue;currency:string};
const obj=(x:unknown):Record<string,unknown>=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:{};
function read(profile:unknown){
 const raw=obj(profile).trialHostedRegistration;
 if(raw===undefined)return;
 const result=row.safeParse(raw);
 if(!result.success)throw new ConflictException('This preview needs reconciliation. No additional checkout was opened.');
 return result.data;
}
function put(profile:unknown,data:RecordRow){return {...obj(profile),trialHostedRegistration:data} as Prisma.InputJsonObject;}
const iso=(s:number)=>new Date(s*1000).toISOString();

export class TrialHostedSignup {
 constructor(private db:Database,private fixture?:{mode:'MOCK_ONLY';transport:TrialRegistrationTransport},private now=()=>Math.floor(Date.now()/1000)){}
 requested(){return process.env.NODE_ENV==='test'&&process.env.TRIAL_HOSTED_SIGNUP_FIXTURE==='true'&&this.fixture?.mode==='MOCK_ONLY';}
 private get merchant(){return {mode:'TEST',revision:'isolated-signup-fixture'} as const;}
 async status(ctx:Context){
  requireTrialOwner(ctx,ctx.companyProfile);
  const progress=readTrialOnboarding(ctx.companyProfile);
  const common={simulation:true,trialOnboarding:progress,channel,authorizationAmount,currency:'INR' as const};
  if(!this.requested()||!progress||progress.state==='CHOOSE_PLAN'||progress.checkoutChannel!==channel)return {...common,available:false,reason:'PROVIDER_NOT_CONNECTED'};
  const bill=readTrialBill(ctx.companyProfile);
  if(bill)return {...common,available:false,status:'VERIFIED',trialBill:bill};
  if(progress.state!=='SETUP_AUTOPAY')return {...common,available:false};
  const item=read(ctx.companyProfile),amount=item?.recurringAmount??await recurringTrialAutoPayPrice(this.db,progress.selectedPlan,progress.cycle);
  if(!amount)return {...common,available:false,reason:'UPI_AMOUNT_NOT_AVAILABLE'};
  if(item?.state==='CREATING')return {...common,available:false,reason:'RECONCILIATION_REQUIRED'};
  return {...common,available:true,recurringAmount:amount,...(item?.state==='READY'?{status:'PENDING',checkout:{expiresAt:iso(item.registration.expiresAt)}}:{})};
 }
 async update(ctx:Context,body:unknown){
  requireTrialOwner(ctx,ctx.companyProfile);
  const tid=tenant(ctx),input=cmd.parse(body),fixture=this.fixture;
  if(!fixture||!this.requested())throw new ServiceUnavailableException('The Razorpay trial signup connection is not enabled. No charge was attempted.');
  const adapter=trialRazorpayRegistration(fixture.transport,this.now);
  const lock=<T>(fn:(tx:Prisma.TransactionClient,company:Profile)=>Promise<T>)=>this.db.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM tenants WHERE id=${tid}::uuid FOR UPDATE`;
   const company=await tx.tenant.findUnique({where:{id:tid},select:{profile:true,currency:true}});
   if(!company)throw new NotFoundException('Workspace not found.');
   await assertFreshTrialOwner(tx,ctx,tid,company.profile);
   return fn(tx,company);
  });
  const requirePending=(profile:unknown)=>{
   const p=readTrialOnboarding(profile);
   if(p?.state!=='SETUP_AUTOPAY'||p.checkoutChannel!==channel)throw new ConflictException('Choose a trial plan first.');
   return p;
  };
  if(input.action==='CREATE'){
   const result=await lock(async(tx,company)=>{
    const p=requirePending(company.profile),existing=read(company.profile);
    if(existing){
     if(existing.state==='READY'&&existing.requestKey===input.requestKey&&existing.recurringAmount===input.expectedRecurringAmount)
      return {kind:'READY',p,expiresAt:existing.registration.expiresAt} as const;
     throw new ConflictException('An earlier checkout is pending or needs review. No additional checkout was created.');
    }
    const amount=await recurringTrialAutoPayPrice(tx,p.selectedPlan,p.cycle);
    if(company.currency!=='INR'||amount!==input.expectedRecurringAmount)throw new ConflictException('Refresh and approve the current plan fee first.');
    const user=await tx.user.findFirst({where:{id:ctx.user.id,tenantId:tid,active:true},select:{name:true,email:true,verifiedEmail:true,registeredMobile:true}});
    if(!user?.email||user.verifiedEmail!==user.email.toLowerCase()||!user.registeredMobile||!obj(company.profile).signupContactsVerifiedAt)
     throw new ForbiddenException('Verified signup contact details are required.');
    const item={state:'CREATING',requestKey:input.requestKey,plan:p.selectedPlan,cycle:p.cycle,recurringAmount:amount} satisfies RecordRow;
    await tx.tenant.update({where:{id:tid},data:{profile:put(company.profile,item)}});
    return {kind:'NEW',item,customer:{name:user.name,email:user.email,phone:user.registeredMobile}} as const;
   });
   if(result.kind==='READY')return {simulation:true,trialOnboarding:result.p,checkout:{expiresAt:iso(result.expiresAt)}};
   const item=result.item;
   // Reservation is already durable. Never retry a possibly successful provider create automatically.
   const {checkoutUrl:_fixtureUrl,...dto}=await adapter.create({...this.merchant,customer:result.customer,tenantId:tid,requestKey:item.requestKey,
      cycle:item.cycle,recurringPaise:item.recurringAmount,authorizationPaise:authorizationAmount,consent:true});
   const registration=proof.parse(dto);
   return lock(async(tx,company)=>{
    const p=requirePending(company.profile),saved=read(company.profile);
    if(saved?.state!=='CREATING'||saved.requestKey!==item.requestKey||p.selectedPlan!==item.plan||p.cycle!==item.cycle)
     throw new ConflictException('The trial checkout changed. No additional checkout was opened.');
    await tx.tenant.update({where:{id:tid},data:{profile:put(company.profile,{...item,state:'READY',registration})}});
    return {simulation:true,trialOnboarding:p,checkout:{expiresAt:iso(registration.expiresAt)}};
   });
  }
  const candidate=await lock(async(_tx,company)=>{
   const bill=readTrialBill(company.profile),p=readTrialOnboarding(company.profile);
   if(bill&&p&&p.state!=='CHOOSE_PLAN'&&p.checkoutChannel===channel)return {done:true,bill,p} as const;
   const progress=requirePending(company.profile),item=read(company.profile);
   if(item?.state!=='READY'||item.plan!==progress.selectedPlan||item.cycle!==progress.cycle||company.currency!=='INR')
    throw new ConflictException('No matching checkout is ready for verification.');
   return {done:false,item} as const;
  });
  if(candidate.done)return {status:'VERIFIED',simulation:true,trialOnboarding:candidate.p,trialBill:candidate.bill};
  // Only server-side fixture invoice, payment and token evidence can transition the state.
  const item=candidate.item;
  const verified=await adapter.verify({...item.registration,checkoutUrl:''},this.merchant);
  if(verified.status==='PENDING')return {status:'PENDING',simulation:true};
  return lock(async(tx,company)=>{
   const existingBill=readTrialBill(company.profile),p=readTrialOnboarding(company.profile);
   if(existingBill&&p&&p.state!=='CHOOSE_PLAN'&&p.checkoutChannel===channel)return {status:'VERIFIED',simulation:true,trialOnboarding:p,trialBill:existingBill};
   const progress=requirePending(company.profile),fresh=read(company.profile);
   if(fresh?.state!=='READY'||fresh.requestKey!==item.requestKey||fresh.registration.invoiceId!==item.registration.invoiceId||
      progress.selectedPlan!==item.plan||progress.cycle!==item.cycle)
     throw new ConflictException('The preview changed before verification.');
   const at=this.now(),trialOnboarding={...progress,state:'TRIAL_BILL' as const};
   const trialBill={reference:'TRIAL-'+randomUUID().toUpperCase(),amount:0,currency:'INR' as const,issuedAt:iso(at),authorizedAt:iso(verified.authorizedAt),
    authorizationAmount,firstChargeAt:iso(verified.notBefore),simulation:true as const};
   // Reuse the simulated receipt bridge only. Nothing here changes live plan terms or registers a charge.
   const profile={...put(company.profile,{...fresh,state:'VERIFIED',paymentId:verified.paymentId}),trialOnboarding,trialBillSandbox:trialBill,
    trialAutoPaySandbox:{state:'VERIFIED',plan:item.plan,cycle:item.cycle,verifiedAt:at,authorizedAt:verified.authorizedAt,firstChargeAt:verified.notBefore}};
   await tx.tenant.update({where:{id:tid},data:{profile}});
   await audit(tx,ctx,'TRIAL_HOSTED_SIGNUP_FIXTURE_VERIFIED','company',tid,progress,trialOnboarding);
   return {status:'VERIFIED',simulation:true,trialOnboarding,trialBill};
  });
 }
}

/** Never expose the hosted checkout's internal ledger in the session view. */
export function publicHostedSignupCompany<T extends {profile:Prisma.JsonValue}>(company:T|null,viewerId?:string){
 if(!company||(obj(company.profile).trialHostedRegistration===undefined&&obj(company.profile).trialCheckoutLane!=='LIVE_PENDING'))return company;
 const {trialHostedRegistration:_registration,trialAutoPaySandbox:_bridge,trialBillSandbox:_bill,trialBillLive:_liveBill,trialCheckoutLane:_lane,...profile}=obj(company.profile);
 return {...company,profile:{...profile,trialOnboarding:readTrialOnboarding(company.profile),...(viewerId&&viewerId===profile.trialOnboardingOwnerId&&readTrialBill(company.profile)?.simulation===false?{trialAutoPayManaged:true}:{})}};
}
