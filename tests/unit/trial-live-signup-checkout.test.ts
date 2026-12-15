import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {TrialLiveSignupCheckout} from '../../apps/api/src/trial-live-signup-checkout';
import {recurringTrialAutoPayPrice} from '../../apps/api/src/trial-autopay-pricing';

test('new live-lane checkout requires verified founder and reserves before provider; blocks retry and old signup',async()=>{
 const now=Math.floor(Date.now()/1000), tenantId=randomUUID(),ownerId=randomUUID(),revision=randomUUID(),requestKey=randomUUID();
 const role={code:'COMPANY_OWNER',scope:'TENANT',permissions:['company:EDIT']};
 const user={id:ownerId,active:true,tenantId,employeeId:null,role,name:'Fixture',email:'owner@example.test',verifiedEmail:'owner@example.test',registeredMobile:'+919876543210'};
 const profile={trialCheckoutLane:'LIVE_PENDING',trialAutoPayRequired:true,trialOnboardingOwnerId:ownerId,signupContactsVerifiedAt:new Date().toISOString(),
  trialOnboarding:{state:'SETUP_AUTOPAY',selectedPlan:'STARTER',cycle:'MONTHLY',checkoutChannel:'RAZORPAY_REGISTRATION_LINK'}};
 const company={profile,currency:'INR',status:'PENDING_TRIAL_AUTOPAY',expiresAt:null};
 const ctx={user,session:{id:randomUUID()},tenantId,ip:'192.0.2.1',companyProfile:profile};
 const tx={
  async $queryRaw(){},
  tenant:{async findUnique(){return company;}},
  user:{async findFirst(){return user;}},
  session:{async findFirst(){return {user};}},
  plan:{async findUnique(){return {name:'STARTER',monthlyPrice:150000};}},
  platformSetting:{async findUnique(){return {value:{gstPercent:18}};}},
 };
 const db={async $transaction(run:Function){return await run(tx);}};
 const amount=await recurringTrialAutoPayPrice(tx as any,'STARTER','MONTHLY');assert(amount);
 let requested=0,reserved=false,saved=false;
 const store={
  async reserve(){if(reserved)return {state:'existing',id:requestKey} as const;reserved=true;return {state:'reserved',id:requestKey} as const;},
  async saveRegistration(){saved=true;return true;},
 };
 const service=new TrialLiveSignupCheckout(db as any,store,async()=>({revision,transport:async(_r,path,body)=>{
  assert(reserved);assert.equal(path,'subscription_registration/auth_links');assert.equal(body?.amount,200);requested++;
  return {id:'inv_Trial000',order_id:'order_Trial000',customer_id:'cust_Trial000',status:'issued',amount:200,currency:'INR',
   partial_payment:false,expire_by:body?.expire_by,receipt:body?.receipt,short_url:'https://rzp.io/i/Fixture123'};
 }}),()=>now);
 const cmd={action:'CREATE',consent:true,requestKey,expectedRecurringAmount:amount};
 await assert.rejects(service.start(ctx,{...cmd,consent:false}));
 company.status='TRIAL';await assert.rejects(service.start(ctx,cmd),/not waiting/);company.status='PENDING_TRIAL_AUTOPAY';
 user.verifiedEmail='other@example.test';await assert.rejects(service.start(ctx,cmd),/Verify the signup/);user.verifiedEmail=user.email;
 await assert.rejects(service.start(ctx,{...cmd,expectedRecurringAmount:amount+100}),/price changed/);
 assert.equal(reserved,false);assert.equal(requested,0);
 const output=await service.start(ctx,cmd);
 assert(saved);assert.equal(output.checkout.checkoutUrl,'https://rzp.io/i/Fixture123');assert.equal(output.authorizationAmount,200);
 await assert.rejects(service.start(ctx,cmd),/No second link/);
 assert.equal(requested,1);
});
