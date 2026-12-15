import {ConflictException,ForbiddenException,NotFoundException,ServiceUnavailableException} from '@nestjs/common';
import {z} from 'zod';
import type {Database} from '../../../packages/database';
import {tenant,type Context} from './context';
import {recurringTrialAutoPayPrice} from './trial-autopay-pricing';
import {assertFreshTrialOwner,readTrialOnboarding,requireTrialOwner} from './trial-onboarding';
import type {TrialLiveRegistrationStore} from './trial-live-registration-store';
import {trialRazorpayRegistration,type TrialRegistrationTransport} from './trial-razorpay-registration';

const command=z.object({action:z.literal('CREATE'),requestKey:z.string().uuid(),
 consent:z.literal(true),expectedRecurringAmount:z.number().int().min(500).max(1500000)}).strict();
const obj=(v:unknown)=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
type TransportBinder=()=>Promise<{revision:string;transport:TrialRegistrationTransport}>;
type Store=Pick<TrialLiveRegistrationStore,'reserve'|'saveRegistration'>;

/** Checkout service candidate; do not put behind public signup until the collector and cancellation are validated. */
export class TrialLiveSignupCheckout {
 constructor(private db:Database,private store:Store,private bind:TransportBinder,
  private now=()=>Math.floor(Date.now()/1000)){}
 async start(ctx:Context,body:unknown){
  const tid=tenant(ctx),input=command.parse(body);
  requireTrialOwner(ctx,ctx.companyProfile);
  const {revision,transport}=await this.bind(); // Check prerequisites without contacting Razorpay or reserving a checkout.
  const ready=await this.db.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM tenants WHERE id=${tid}::uuid FOR UPDATE`;
   const company=await tx.tenant.findUnique({where:{id:tid},select:{currency:true,profile:true,status:true,expiresAt:true}});
   if(!company)throw new NotFoundException('Workspace not found.');
   await assertFreshTrialOwner(tx,ctx,tid,company.profile);
   const profile=obj(company.profile),flow=readTrialOnboarding(profile);
   if(profile.trialCheckoutLane!=='LIVE_PENDING'||
     flow?.state!=='SETUP_AUTOPAY'||flow.checkoutChannel!=='RAZORPAY_REGISTRATION_LINK'||
     company.status!=='PENDING_TRIAL_AUTOPAY'||company.expiresAt!==null||company.currency!=='INR')
    throw new ConflictException('This workspace is not waiting for live trial authorization.');
   const amount=await recurringTrialAutoPayPrice(tx,flow.selectedPlan,flow.cycle);
   if(amount!==input.expectedRecurringAmount)
    throw new ConflictException('The plan price changed. Review the current fee before approving AutoPay.');
   const user=await tx.user.findFirst({where:{id:ctx.user.id,tenantId:tid,active:true},select:{name:true,email:true,verifiedEmail:true,registeredMobile:true}});
   if(!user?.email||user.verifiedEmail!==user.email.toLowerCase()||!user.registeredMobile||!profile.signupContactsVerifiedAt)
    throw new ForbiddenException('Verify the signup email and mobile number first.');
   const terms={tenantId:tid,ownerId:ctx.user.id,plan:flow.selectedPlan,cycle:flow.cycle,gatewayRevision:revision,
    requestKey:input.requestKey,amountPaise:amount};
   const reservation=await this.store.reserve(terms,tx);
   if(reservation.state!=='reserved')throw new ConflictException('An existing authorization needs to be checked. No second link was requested.');
   return {terms,customer:{name:user.name,email:user.email,phone:user.registeredMobile},reservationId:reservation.id};
  });
  const {terms,customer,reservationId}=ready;
  // A lost/ambiguous response leaves CREATING for reconciliation, never a second POST.
  const result=await trialRazorpayRegistration(transport,this.now).create({mode:'LIVE',revision,tenantId:tid,
   requestKey:terms.requestKey,cycle:terms.cycle,recurringPaise:terms.amountPaise,customer,authorizationPaise:200,consent:true});
  if(!await this.store.saveRegistration(terms,reservationId,result))
   throw new ServiceUnavailableException('The authorization could not be saved. No checkout link was shown.');
  return {simulation:false as const,authorizationAmount:200 as const,currency:'INR' as const,
   recurringAmount:terms.amountPaise,checkout:{checkoutUrl:result.checkoutUrl,expiresAt:new Date(result.expiresAt*1000).toISOString()}};
 }
}
