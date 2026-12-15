import {ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {planModuleFeatures} from '../../../packages/plan-access';
import {pricedPlan} from '../../../packages/subscription-policy';
import type {Database} from '../../../packages/database';
import {audit,requirePermission,tenant,type Context} from './context';
import {recurringTrialAutoPayPrice} from './trial-autopay-pricing';

const plan=z.enum(['STARTER','GROWTH','ENTERPRISE']);
const cycle=z.enum(['MONTHLY','YEARLY']);
const choices=z.object({selectedPlan:plan,cycle,checkoutChannel:z.literal('RAZORPAY_REGISTRATION_LINK').optional()});
const state=z.discriminatedUnion('state',[
  z.object({state:z.literal('CHOOSE_PLAN')}),
  choices.extend({state:z.literal('SETUP_AUTOPAY')}),
  choices.extend({state:z.literal('TRIAL_BILL')}),
  choices.extend({state:z.literal('WELCOME'),trialBillAcknowledged:z.literal(true).optional()}),
  choices.extend({state:z.literal('COMPLETE'),trialBillAcknowledged:z.literal(true).optional()}),
]);
const action=z.discriminatedUnion('action',[
  z.object({action:z.literal('SELECT_PLAN'),plan,cycle}).strict(),
  z.object({action:z.literal('ACK_TRIAL_BILL')}).strict(),
  z.object({action:z.literal('ENTER_WORKSPACE')}).strict(),
]);
type TrialOnboarding=z.infer<typeof state>;

function object(value:unknown){
  return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
}

const trialBillSchema=z.object({
  reference:z.string().regex(/^TRIAL-[0-9A-F-]{36}$/),amount:z.literal(0),currency:z.literal('INR'),
  issuedAt:z.iso.datetime(),authorizedAt:z.iso.datetime(),authorizationAmount:z.literal(200),firstChargeAt:z.iso.datetime(),simulation:z.boolean(),
});
export function readTrialBill(profile:unknown){
  const metadata=object(profile),attempt=object(metadata.trialAutoPaySandbox);
  if(metadata.trialCheckoutLane==='LIVE_PENDING'){
    const parsed=trialBillSchema.safeParse(metadata.trialBillLive);
    if(!parsed.success||parsed.data.simulation||
      Date.parse(parsed.data.firstChargeAt)-Date.parse(parsed.data.authorizedAt)!==259200000||
      Date.parse(parsed.data.issuedAt)<Date.parse(parsed.data.authorizedAt))return null;
    return parsed.data;
  }
  if(metadata.trialAutoPayRequired!==true||attempt.state!=='VERIFIED')return null;
  const parsed=trialBillSchema.safeParse(metadata.trialBillSandbox);
  if(!parsed.success||!parsed.data.simulation||typeof attempt.verifiedAt!=='number'||typeof attempt.authorizedAt!=='number'||typeof attempt.firstChargeAt!=='number'||
     Date.parse(parsed.data.issuedAt)!==attempt.verifiedAt*1000||
     Date.parse(parsed.data.authorizedAt)!==attempt.authorizedAt*1000||
     Date.parse(parsed.data.firstChargeAt)!==attempt.firstChargeAt*1000)return null;
  return parsed.data;
}

export function readTrialOnboarding(profile:unknown):TrialOnboarding|null {
  const metadata=object(profile),marker=metadata.trialOnboarding;
  if(marker===undefined||marker===null)return metadata.trialCheckoutLane==='LIVE_PENDING'?{state:'CHOOSE_PLAN'}:null;
  // A malformed persisted marker cannot accidentally remove the gate.
  const parsed=state.safeParse(marker);
  if(!parsed.success)return {state:'CHOOSE_PLAN'};
  const progress=parsed.data;
  if((metadata.trialAutoPayRequired===true||metadata.trialCheckoutLane==='LIVE_PENDING')&&(progress.state==='TRIAL_BILL'||progress.state==='WELCOME'||progress.state==='COMPLETE')){
    const receipt=object(metadata.trialCheckoutLane==='LIVE_PENDING'?metadata.trialBillLive:metadata.trialAutoPaySandbox),selection={selectedPlan:progress.selectedPlan,cycle:progress.cycle,...(progress.checkoutChannel?{checkoutChannel:progress.checkoutChannel}:{})};
    if((metadata.trialCheckoutLane==='LIVE_PENDING'?progress.checkoutChannel!=='RAZORPAY_REGISTRATION_LINK':receipt.state!=='VERIFIED')||receipt.plan!==progress.selectedPlan||receipt.cycle!==progress.cycle||!readTrialBill(profile))
      return {...selection,state:'SETUP_AUTOPAY'};
    if(progress.state!=='TRIAL_BILL'&&progress.trialBillAcknowledged!==true)
      return {...selection,state:'TRIAL_BILL'};
  }
  return progress;
}

export class TrialOnboardingRequired extends ForbiddenException{
  constructor(){super('Finish trial setup before opening your workspace.');}
}

export function requireTrialOwner(ctx:Context,profile:unknown){
  const tid=tenant(ctx);
  requirePermission(ctx,'company','EDIT');
  if(ctx.session.proxyParentSessionId||ctx.session.proxyGrant||ctx.user.employeeId||
     !['COMPANY_OWNER','HR_ADMIN'].includes(ctx.user.role.code)||
     object(profile).trialOnboardingOwnerId!==ctx.user.id)
    throw new ForbiddenException('Only the original signup account can complete trial setup.');
  return tid;
}

export async function trialOnboardingCatalog(db:Database,ctx:Context,autopaySandbox=false){
  const tenantId=requireTrialOwner(ctx,ctx.companyProfile);
  const [company,plans,payment]=await Promise.all([
    db.tenant.findUnique({where:{id:tenantId},select:{id:true,code:true,name:true,logo:true,status:true,plan:true,expiresAt:true,currency:true,profile:true}}),
    db.plan.findMany({where:{name:{in:plan.options}},orderBy:{monthlyPrice:'asc'}}),
    db.platformSetting.findUnique({where:{key:'billing-payment'},select:{value:true}}),
  ]);
  if(!company)throw new NotFoundException('Workspace not found.');
  const live=object(company.profile).trialCheckoutLane==='LIVE_PENDING';
  const trialOnboarding=readTrialOnboarding(company.profile),paymentSettings=object(payment?.value),trialBill=readTrialBill(company.profile);
  const gstPercent=Math.max(0,Math.min(100,Number(paymentSettings.gstPercent??process.env.PAYMENT_GST_PERCENT??18)));
  return {company:{...company,profile:{trialOnboarding}},plans:plans.map(p=>({...pricedPlan(p),moduleFeatures:planModuleFeatures(p.name)})),
    trialOnboarding,gstPercent,pricesIncludeGst:paymentSettings.pricesIncludeGst===true,...(trialBill?{trialBill}:{}),
    ...((autopaySandbox||live)&&(trialOnboarding?.state==='CHOOSE_PLAN'||trialOnboarding?.state==='SETUP_AUTOPAY')?{trialAutoPayRequired:true}:{})};

}

export async function assertFreshTrialOwner(tx:Prisma.TransactionClient,ctx:Context,tenantId:string,profile:unknown){
    requireTrialOwner(ctx,profile);
    const session=await tx.session.findFirst({
      where:{id:ctx.session.id,tenantId,userId:ctx.user.id,expiresAt:{gt:new Date()},proxyParentSessionId:null,proxyGrant:false},
      select:{user:{select:{id:true,active:true,tenantId:true,employeeId:true,role:{select:{code:true,scope:true,permissions:true}}}}},
    });
    if(!session?.user.active||session.user.tenantId!==tenantId)
      throw new ForbiddenException('Sign in again to complete trial setup.');
    requireTrialOwner({...ctx,user:session.user},profile);
}

export async function updateTrialOnboarding(db:Database,ctx:Context,body:unknown,autopaySandbox=false,hostedFixture=false){
  const tenantId=tenant(ctx),input=action.parse(body);
  return db.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM tenants WHERE id=${tenantId}::uuid FOR UPDATE`;
    const company=await tx.tenant.findUnique({where:{id:tenantId},select:{profile:true,currency:true}});
    if(!company)throw new NotFoundException('Workspace not found.');
    const current=readTrialOnboarding(company.profile);
    if(!current)throw new NotFoundException('Trial setup is not required for this workspace.');
    await assertFreshTrialOwner(tx,ctx,tenantId,company.profile);
    let next:TrialOnboarding;
    const trialBill=readTrialBill(company.profile),live=object(company.profile).trialCheckoutLane==='LIVE_PENDING';
    if(input.action==='SELECT_PLAN'){
      if(current.state==='COMPLETE')throw new ConflictException('Trial setup is already complete.');
      if((live&&current.state!=='CHOOSE_PLAN')||current.state==='SETUP_AUTOPAY'||object(company.profile).trialAutoPaySandbox!==undefined){
        if(current.state!=='CHOOSE_PLAN'&&current.selectedPlan===input.plan&&current.cycle===input.cycle)return {trialOnboarding:current};
        throw new ConflictException('Use the selected plan for this AutoPay setup.');
      }
      const catalogPlan=await tx.plan.findUnique({where:{name:input.plan}});
      if(!catalogPlan)throw new NotFoundException('This plan is no longer available.');
      const price=pricedPlan(catalogPlan),amount=input.cycle==='YEARLY'?price.yearlyPrice:price.monthlyPrice;
      if(typeof amount!=='number'||!Number.isFinite(amount)||amount<=0)
        throw new ConflictException('This billing cycle is not available for the selected plan. Choose another cycle or plan.');
      const requiresAutoPay=(autopaySandbox||live)&&current.state==='CHOOSE_PLAN';
      if(requiresAutoPay&&(company.currency!=='INR'||await recurringTrialAutoPayPrice(tx,input.plan,input.cycle)===null))
        throw new ConflictException('This plan and billing cycle are not eligible for UPI AutoPay at the tax-inclusive price. Choose another plan or cycle.');
      next={state:requiresAutoPay?'SETUP_AUTOPAY':'WELCOME',selectedPlan:input.plan,cycle:input.cycle,...(requiresAutoPay&&(hostedFixture||live)?{checkoutChannel:'RAZORPAY_REGISTRATION_LINK' as const}:{})};
      if(current.state==='WELCOME'&&current.selectedPlan===input.plan&&current.cycle===input.cycle)return {trialOnboarding:current};
    }else if(input.action==='ACK_TRIAL_BILL'){
      if(!trialBill||(current.state!=='TRIAL_BILL'&&current.state!=='WELCOME'&&current.state!=='COMPLETE'))
        throw new ConflictException('Verify the ₹2 UPI setup before acknowledging the ₹0 trial confirmation.');
      if(current.state!=='TRIAL_BILL')return {trialOnboarding:current,trialBill};
      next={...current,state:'WELCOME',trialBillAcknowledged:true};
    }else{
      if(current.state==='COMPLETE')return {trialOnboarding:current};
      if(current.state==='SETUP_AUTOPAY')throw new ConflictException('Verify the ₹2 AutoPay setup before entering the workspace.');
      if(current.state==='TRIAL_BILL')throw new ConflictException('Acknowledge the ₹0 trial confirmation before entering the workspace.');
      if(current.state!=='WELCOME')throw new ConflictException('Choose a plan before entering the workspace.');
      next={...current,state:'COMPLETE'};
    }
    const profile={...object(company.profile),trialOnboarding:next,...(next.state==='SETUP_AUTOPAY'?{trialAutoPayRequired:true}:{})} as Prisma.InputJsonObject;
    await tx.tenant.update({where:{id:tenantId},data:{profile}});
    await audit(tx,ctx,input.action==='SELECT_PLAN'?'TRIAL_ONBOARDING_PLAN_SELECTED':input.action==='ACK_TRIAL_BILL'?(live?'TRIAL_BILL_ACKNOWLEDGED':'TRIAL_BILL_SIMULATION_ACKNOWLEDGED'):'TRIAL_ONBOARDING_COMPLETED','company',tenantId,current,next);
    return {trialOnboarding:next,...(input.action==='ACK_TRIAL_BILL'&&trialBill?{trialBill}:{})};
  });
}
