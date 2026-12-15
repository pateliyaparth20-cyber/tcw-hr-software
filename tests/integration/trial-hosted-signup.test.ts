import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {AuthService} from '../../apps/api/src/auth';
import {createApp} from '../../apps/api/src/app';
import {SignupVerification} from '../../apps/api/src/signup-verification';
import {TrialHostedSignup} from '../../apps/api/src/trial-hosted-signup';
import {WhatsApp} from '../../apps/api/src/whatsapp';
import {seed} from '../../prisma/seed';
import {embeddedDatabase} from '../helpers/database';

test('hosted fixture connects verified signup to one checkout, verified ₹0 bill, and then workspace',async()=>{
 const env={...process.env};Object.assign(process.env,{NODE_ENV:'test',APP_ORIGINS:'http://localhost:3000',PUBLIC_SIGNUP_ENABLED:'true',
  SIGNUP_WHATSAPP_OTP_TEMPLATE:'synthetic_signup',CONFIG_ENCRYPTION_KEY:'synthetic-fixture-config-key-not-production',
  EMAIL_OUTBOX_ENABLED:'false',TRIAL_HOSTED_SIGNUP_FIXTURE:'true'});
 const {db,close}=await embeddedDatabase();
 const {app,api}=await createApp(db);
 let time=Math.floor(Date.now()/1000),paid=false,wrong=true,creates=0,amount=0;
 let invoice:Record<string,unknown>;
 const whatsapp=new WhatsApp(db);let emailCode='',whatsappCode='';
 whatsapp.sendSignupCode=async(_destination,_template,code)=>{whatsappCode=code;return true;};
 const verification=new SignupVerification(db,whatsapp,async payload=>{emailCode=String(payload.code);});
 api.auth=new AuthService(db,verification);
 api.trialHosted=new TrialHostedSignup(db,{mode:'MOCK_ONLY',transport:async(revision,path,body)=>{
  assert.equal(revision,'isolated-signup-fixture');
  if(path==='subscription_registration/auth_links'){
   creates++;
   assert.equal(body?.amount,200);assert.equal(body?.sms_notify,false);assert.equal(body?.email_notify,false);
   invoice={id:'inv_Trial000',order_id:'order_Trial000',customer_id:'cust_Trial000',status:'issued',amount:200,currency:'INR',partial_payment:false,
    expire_by:body?.expire_by,invoice_number:body?.receipt,short_url:'https://rzp.io/i/Fixture123'};
   return invoice;
  }
  if(path==='invoices/inv_Trial000')return {...invoice,...(paid?{status:'paid',amount_paid:200,amount_due:0,payment_id:'pay_Trial000',paid_at:time-1}:{})};
  if(path==='payments/pay_Trial000')return {id:'pay_Trial000',order_id:'order_Trial000',invoice_id:'inv_Trial000',customer_id:'cust_Trial000',method:'upi',
   currency:'INR',amount:wrong?500:200,captured:true,status:'captured',amount_refunded:0,token_id:'token_Trial000'};
  if(path==='customers/cust_Trial000/tokens/token_Trial000')return {id:'token_Trial000',method:'upi',recurring:true,recurring_details:{status:'confirmed'},
   expired_at:time+364*86400,max_amount:amount};
  assert.fail('Unexpected provider request '+path);
 }},()=>time);
 await seed(db,{adminEmail:'platform@example.test',adminPassword:'SyntheticPlatform99!'});
 await app.listen(0,'127.0.0.1');
 const base='http://127.0.0.1:'+(app.getHttpServer().address() as {port:number}).port+'/api/';
 type Session={cookie:string;csrf:string};
 let founder:Session|undefined;
 const call=async(path:string,body?:unknown,session=founder)=>{
  const response=await fetch(base+path,{method:body?'POST':'GET',headers:{Origin:'http://localhost:3000','X-PeopleOS-Portal':'TENANT',
   ...(session?{Cookie:session.cookie,'X-CSRF-Token':session.csrf}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  return {status:response.status,data:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
 };
 try{
  const cred={companyName:'Hosted QA Workspace',ownerName:'QA Fixture',ownerEmail:'hosted-founder@example.test',phone:'+919000000016',password:'SyntheticFounder99!',acceptTerms:true,contactConsent:true};
  const issued=await verification.issue({ownerEmail:cred.ownerEmail,phone:cred.phone,allowWhatsAppCode:true},'192.0.2.43');
  const signup=await call('auth/signup',{...cred,verification:{id:issued.id,emailCode,whatsappCode}});
  assert.equal(signup.status,200,JSON.stringify(signup.data));assert.equal(signup.data.company.profile.trialOnboarding.state,'CHOOSE_PLAN');
  founder={cookie:signup.cookie!,csrf:signup.data.csrf};
  const tid=signup.data.company.id, select={action:'SELECT_PLAN',plan:'STARTER',cycle:'MONTHLY'},advance='subscription/trial-onboarding',hosted='subscription/trial-razorpay';
  assert.equal((await call('dashboard')).status,403);
  assert.equal((await call(advance,select)).data.trialOnboarding.checkoutChannel,'RAZORPAY_REGISTRATION_LINK');
  assert.equal((await call('subscription/trial-autopay')).status,403);
  const quote=await call(hosted);assert.equal(quote.data.available,true);amount=quote.data.recurringAmount;assert(amount>200);
  const create={action:'CREATE',requestKey:randomUUID(),consent:true,expectedRecurringAmount:amount};
  assert.equal((await call(hosted,{...create,expectedRecurringAmount:amount+100})).status,409);
  assert.equal(creates,0);
  process.env.NODE_ENV='production';
  assert.equal((await call(hosted,create)).status,503);
  assert.equal(creates,0);
  process.env.NODE_ENV='test';
  const created=await call(hosted,create);
  assert.equal(created.status,200,JSON.stringify(created.data));assert.equal(created.data.simulation,true);
  assert.equal(created.data.checkout.checkoutUrl,undefined);
  assert.deepEqual((await call(hosted,create)).data,created.data);
  assert.equal((await call(hosted,{...create,requestKey:randomUUID()})).status,409);
  assert.equal(creates,1);
  assert.equal((await call('auth/me')).data.company.profile.trialHostedRegistration,undefined);
  assert.equal((await call(hosted,{action:'VERIFY',paymentId:'pay_Forged'})).status,400);
  assert.equal((await call(hosted,{action:'VERIFY'})).data.status,'PENDING');
  paid=true;time+=30;
  assert.notEqual((await call(hosted,{action:'VERIFY'})).status,200);
  assert.equal((await call('subscription')).data.trialBill,undefined);
  assert.equal((await call(advance,{action:'ENTER_WORKSPACE'})).status,409);
  wrong=false;
  const confirmed=await call(hosted,{action:'VERIFY'});assert.equal(confirmed.status,200,JSON.stringify(confirmed.data));
  assert.equal(confirmed.data.trialBill.amount,0);
  assert.equal(confirmed.data.trialBill.authorizationAmount,200);
  assert.equal(Date.parse(confirmed.data.trialBill.firstChargeAt)-Date.parse(confirmed.data.trialBill.authorizedAt),72*3600000);
  assert.deepEqual((await call(hosted,{action:'VERIFY'})).data.trialBill,confirmed.data.trialBill);
  assert.equal((await call('dashboard')).status,403);
  assert.equal((await call(advance,{action:'ENTER_WORKSPACE'})).status,409);
  const ack=await call(advance,{action:'ACK_TRIAL_BILL'});assert.equal(ack.data.trialOnboarding.trialBillAcknowledged,true);
  assert.equal((await call('dashboard')).status,403);
  assert.equal((await call(advance,{action:'ENTER_WORKSPACE'})).status,200);
  assert.equal((await call('dashboard')).status,200);
  assert.equal(await db.billingCheckout.count({where:{tenantId:tid}}),0);
  assert.equal(await db.billingCharge.count({where:{tenantId:tid}}),0);
 }finally{
  await app.close();await close();
  for(const key of Object.keys(process.env))if(!(key in env))delete process.env[key];
  Object.assign(process.env,env);
 }
});
