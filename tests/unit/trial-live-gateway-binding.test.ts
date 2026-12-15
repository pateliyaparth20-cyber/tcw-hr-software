import assert from 'node:assert/strict';
import test from 'node:test';
import {SubscriptionGateway} from '../../apps/api/src/subscription-gateway';

test('live registration transport is opt-in, revision-bound, and cannot submit a debit',async()=>{
 const rev='d82fe389-34bd-4121-8ab1-4ad8aca59b8b',env=process.env.TRIAL_RAZORPAY_LIVE_ENABLED,calls:any[]=[];
 let mode='LIVE',signed=1,activeRevision=rev,credentialMode='LIVE';
 const db={
  platformSetting:{async findUnique({where:{key}}:any){
   return {value:key==='billing-gateway'?{enabled:true,autoPayEnabled:true,mode,revisions:{LIVE:activeRevision}}:{mode:credentialMode,keyId:'rzp_live_dummy',ciphertext:'fixture'}};
  }},
  billingGatewayEvent:{async count(){return signed;}}
 };
 const gateway=new SubscriptionGateway(db as any);
 gateway.request=async (_version,path,body)=>{calls.push([path,body]);return {ok:true};};
 try {
  delete process.env.TRIAL_RAZORPAY_LIVE_ENABLED;
  await assert.rejects(gateway.bindLiveTrialRegistration(rev),/not enabled/);
  process.env.TRIAL_RAZORPAY_LIVE_ENABLED='true';
  mode='TEST';await assert.rejects(gateway.bindLiveTrialRegistration(rev),/not ready/);mode='LIVE';
  credentialMode='TEST';await assert.rejects(gateway.bindLiveTrialRegistration(rev),/not ready/);credentialMode='LIVE';
  signed=0;await assert.rejects(gateway.bindLiveTrialRegistration(rev),/signed webhook/);signed=1;
  const send=await gateway.bindLiveTrialRegistration(rev);
  await assert.rejects(send('wrong','invoices/inv_abc123'),/Invalid/);
  for(const path of ['payments/create/recurring','orders','invoices/inv_abc123?x=1','customers/cust_abc123/tokens'])await assert.rejects(send(rev,path,{}),/Invalid/);
  const body={amount:200,currency:'INR',type:'link',subscription_registration:{method:'upi'},email_notify:false,sms_notify:false};
  await assert.rejects(send(rev,'subscription_registration/auth_links',{...body,amount:500}),/exactly/);
  await assert.rejects(send(rev,'subscription_registration/auth_links',{...body,email_notify:true}),/exactly/);
  assert.equal(calls.length,0);
  await send(rev,'subscription_registration/auth_links',body);
  await send(rev,'invoices/inv_abc123');
  activeRevision='new';await assert.rejects(send(rev,'payments/pay_abc123'),/changed/);
  assert.equal(calls.length,2);
 }finally{if(env===undefined)delete process.env.TRIAL_RAZORPAY_LIVE_ENABLED;else process.env.TRIAL_RAZORPAY_LIVE_ENABLED=env;}
});
