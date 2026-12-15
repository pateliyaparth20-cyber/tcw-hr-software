import {ConflictException,ServiceUnavailableException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import type {Database} from '../../../packages/database';
import type {Context} from './context';
import {recurringTrialAutoPayPrice} from './trial-autopay-pricing';
import {assertFreshTrialOwner,readTrialBill,readTrialOnboarding,requireTrialOwner} from './trial-onboarding';
import {trialRazorpayRegistration,type TrialRegistrationTransport} from './trial-razorpay-registration';
import type {TrialLiveRegistrationStore} from './trial-live-registration-store';
import type {TrialLiveSignupCheckout} from './trial-live-signup-checkout';

const verify=z.object({action:z.literal('VERIFY')}).strict();
export const isLiveTrialSignup=(profile:unknown)=>
 !!profile&&typeof profile==='object'&&!Array.isArray(profile)&&'trialCheckoutLane' in profile&&profile.trialCheckoutLane==='LIVE_PENDING';
export class TrialLiveSignupRoute{
 constructor(private db:Database,private store:TrialLiveRegistrationStore,private checkout:TrialLiveSignupCheckout,
  private bind:(revision:string)=>Promise<TrialRegistrationTransport>,private clock?:()=>number){}
 private async context(ctx:Context){
  const tid=requireTrialOwner(ctx,ctx.companyProfile);
  return this.db.$transaction(async tx=>{
   const company=await tx.tenant.findUnique({where:{id:tid},select:{profile:true}});
   if(!isLiveTrialSignup(company?.profile))throw new ConflictException('This signup is not using this trial checkout.');
   await assertFreshTrialOwner(tx,ctx,tid,company!.profile);
   return {tid,progress:readTrialOnboarding(company!.profile),bill:readTrialBill(company!.profile)};
  });
 }
 async status(ctx:Context){
  const {tid,progress,bill}=await this.context(ctx);
  const common={simulation:false as const,channel:'RAZORPAY_REGISTRATION_LINK' as const,authorizationAmount:200 as const,currency:'INR' as const,trialOnboarding:progress};
  if(bill)return {...common,status:'VERIFIED',trialBill:bill};
  if(progress?.state!=='SETUP_AUTOPAY')return {...common,available:false};
  const row=await this.store.forOwner(tid,ctx.user.id);
  const amount=row?.amountPaise??await recurringTrialAutoPayPrice(this.db,progress.selectedPlan,progress.cycle);
  if(!amount)return {...common,available:false};
  if(row?.state==='CREATING')return {...common,available:false,status:'RECONCILIATION_REQUIRED',recurringAmount:amount};
  const pending=row?.registration;
  if(!pending)return {...common,available:true,recurringAmount:amount};
  // Resume an existing link through a read only; never create a second authorization.
  const checkoutUrl=await trialRazorpayRegistration(await this.bind(pending.revision),this.clock).resume(pending);
  const expiresAt=new Date(pending.expiresAt*1000).toISOString();
  return {...common,available:true,status:'PENDING',recurringAmount:amount,checkout:{expiresAt,...(checkoutUrl?{checkoutUrl}:{})}};
 }
 async update(ctx:Context,body:unknown){
  if(body&&typeof body==='object'&&'action' in body&&body.action==='CREATE')return this.checkout.start(ctx,body);
  verify.parse(body);
  const {tid,progress,bill}=await this.context(ctx);
  if(bill)return {status:'VERIFIED',simulation:false,trialOnboarding:progress,trialBill:bill};
  if(progress?.state!=='SETUP_AUTOPAY')throw new ConflictException('Choose a plan before verifying AutoPay.');
  const row=await this.store.forOwner(tid,ctx.user.id);
  if(!row?.registration)return {status:'PENDING',simulation:false,trialOnboarding:progress};
  const proof=await trialRazorpayRegistration(await this.bind(row.registration.revision),this.clock)
    .verify(row.registration,{mode:'LIVE',revision:row.registration.revision});
  if(proof.status!=='VERIFIED')return {status:'PENDING',simulation:false,trialOnboarding:progress};
  const recorded=await this.store.recordVerified({registration:row.registration,reservationId:row.id},proof);
  if(recorded==='conflict')throw new ConflictException('The Razorpay authorization does not match this signup.');
  const updated=await this.context(ctx);
  if(!updated.bill)throw new ServiceUnavailableException('The trial receipt is not available yet.');
  return {status:'VERIFIED',simulation:false,trialOnboarding:updated.progress,trialBill:updated.bill};
 }
}

type Activate=ConstructorParameters<typeof TrialLiveRegistrationStore>[1];
/** Only invoked by the same DB transaction that durably records checked Razorpay proof. */
export const activateAuthorizedSignup:Activate=async(tx,terms,proof,reference)=>{
 const workspace=await tx.tenant.findUnique({where:{id:terms.tenantId},select:{profile:true,status:true,currency:true,expiresAt:true}});
 const profile=workspace?.profile;
 const state=readTrialOnboarding(profile);
 if(!isLiveTrialSignup(profile)||workspace?.status!=='PENDING_TRIAL_AUTOPAY'||workspace.currency!=='INR'||workspace.expiresAt!==null||
    state?.state!=='SETUP_AUTOPAY'||state.checkoutChannel!=='RAZORPAY_REGISTRATION_LINK'||state.selectedPlan!==terms.plan||state.cycle!==terms.cycle||
    (profile as {trialOnboardingOwnerId?:unknown}).trialOnboardingOwnerId!==terms.ownerId)
  throw new ConflictException('Workspace or selected plan changed before trial activation.');
 const owner=await tx.user.findFirst({where:{id:terms.ownerId,tenantId:terms.tenantId,active:true,employeeId:null,role:{code:{in:['HR_ADMIN','COMPANY_OWNER']}}},
  select:{email:true,verifiedEmail:true,registeredMobile:true}});
 if(!owner||owner.verifiedEmail!==owner.email.toLowerCase()||!owner.registeredMobile)
  throw new ConflictException('The verified signup owner is no longer available.');
 const plan=await tx.plan.findUnique({where:{name:terms.plan},select:{employeeLimit:true}});
 if(!plan)throw new ConflictException('The selected trial plan is no longer available.');
 const authorizedAt=new Date(proof.authorizedAt*1000).toISOString(),expiresAt=new Date(proof.notBefore*1000);
 const trialBillLive={reference,plan:terms.plan,cycle:terms.cycle,amount:0,currency:'INR',authorizationAmount:200,
  authorizedAt,issuedAt:new Date().toISOString(),firstChargeAt:expiresAt.toISOString(),simulation:false};
 await tx.tenant.update({where:{id:terms.tenantId},data:{status:'TRIAL',plan:terms.plan,employeeLimit:plan.employeeLimit,expiresAt,
  profile:{...(profile as Prisma.JsonObject),trialStartedAt:authorizedAt,trialOriginalEndsAt:expiresAt.toISOString(),
   trialFollowupStatus:'PENDING',trialNextFollowupAt:expiresAt.toISOString(),trialBillLive,trialOnboarding:{...state,state:'TRIAL_BILL'}}}});
 await tx.auditLog.create({data:{tenantId:terms.tenantId,actorId:terms.ownerId,action:'TRIAL_AUTOPAY_VERIFIED',
  entity:'tenants',entityId:terms.tenantId,after:{plan:terms.plan,cycle:terms.cycle,reference}}});
};
