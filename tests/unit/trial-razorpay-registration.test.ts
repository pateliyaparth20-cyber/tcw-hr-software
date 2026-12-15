import {test} from 'node:test';
import assert from 'node:assert/strict';
import {trialRazorpayRegistration,type TrialRegistrationInput,type TrialRegistrationTransport} from '../../apps/api/src/trial-razorpay-registration';

const timestamp=1797338400,paise=177000;
const merchant={mode:'TEST',revision:'merchant-revision-001'} as const;
const base:TrialRegistrationInput={...merchant,tenantId:'10000000-0000-4000-8000-000000000001',requestKey:'10000000-0000-4000-8000-000000000002',
 cycle:'MONTHLY',recurringPaise:paise,authorizationPaise:200,consent:true,customer:{name:'QA Fixture',email:'qa@example.test',phone:'+919876543210'}};
function fixture(){
 let paid=false,at=timestamp;
 const overrides={registration:{} as Record<string,unknown>,invoice:{} as Record<string,unknown>,payment:{} as Record<string,unknown>,token:{} as Record<string,unknown>};
 const calls:{revision:string;path:string;body?:Record<string,unknown>}[]=[];
 let invoice:Record<string,unknown>;
 const transport:TrialRegistrationTransport=async(revision,path,body)=>{
  calls.push({revision,path,body});
  if(path==='subscription_registration/auth_links'){
   invoice={id:'inv_Trial000',order_id:'order_Trial000',customer_id:'cust_Trial000',status:'issued',amount:200,currency:'INR',partial_payment:false,
      expire_by:timestamp+900,invoice_number:body?.receipt,short_url:'https://rzp.io/i/Fixture123'};
   return {...invoice,...overrides.registration};
  }
  if(path==='invoices/inv_Trial000')return {...invoice,...(paid?{status:'paid',amount_paid:200,amount_due:0,payment_id:'pay_Trial000',paid_at:timestamp+30}:{}),...overrides.invoice};
  if(path==='payments/pay_Trial000')return {id:'pay_Trial000',order_id:'order_Trial000',invoice_id:'inv_Trial000',customer_id:'cust_Trial000',
   method:'upi',amount:200,currency:'INR',captured:true,status:'captured',amount_refunded:0,token_id:'token_Trial000',...overrides.payment};
  if(path==='customers/cust_Trial000/tokens/token_Trial000')return {id:'token_Trial000',method:'upi',recurring:true,recurring_details:{status:'confirmed'},
   expired_at:timestamp+365*86400,max_amount:paise,...overrides.token};
  assert.fail('Unexpected fixture path');
 };
 return {calls,overrides,api:trialRazorpayRegistration(transport,()=>at),pay(){paid=true;at=timestamp+32}};
}
test('registration sends 200 paise with a separate mandate cap and no auto-notification',async()=>{
 const f=fixture(),p=await f.api.create(base);
 const args=f.calls[0].body!;
 assert.equal(args.amount,200);assert.equal(args.currency,'INR');
 assert.deepEqual(args.subscription_registration,{method:'upi',max_amount:paise,expire_at:timestamp+365*86400,frequency:'monthly'});
 assert.equal(args.email_notify,false);assert.equal(args.sms_notify,false);
 assert.equal(p.checkoutUrl,'https://rzp.io/i/Fixture123');
 assert.match(p.reference,/^TCWTRIAL-[a-f0-9]{28}$/);
});
test('wrong requested amount/no consent or cap rejects before adapter call',async()=>{
 for(const edit of [{authorizationPaise:500},{consent:false},{recurringPaise:1500001},{customer:{...base.customer,phone:'+12025550123'}}]){
  const f=fixture();await assert.rejects(f.api.create({...base,...edit} as TrialRegistrationInput));assert.equal(f.calls.length,0);
 }
});
test('wrong provider amount or redirect returns no usable payment link',async()=>{
 for(const edit of [{amount:500},{amount:null},{currency:'USD'},{expire_by:timestamp+86400},{short_url:'https://rzp.io.example.com/i/Fixture123'},{short_url:'https://rzp.io@evil.example/i/Fixture123'}]){
  const f=fixture();Object.assign(f.overrides.registration,edit);await assert.rejects(f.api.create(base));
 }
});
test('only a captured ₹2 payment with matching confirmed token verifies; first debit floor is 72 hours',async()=>{
 const f=fixture(),pending=await f.api.create(base);
 assert.deepEqual(await f.api.verify(pending,merchant),{status:'PENDING'});
 f.pay();
 assert.deepEqual(await f.api.verify(pending,merchant),{status:'VERIFIED',currency:'INR',authorizationPaise:200,paymentId:'pay_Trial000',
  tokenId:'token_Trial000',customerId:'cust_Trial000',authorizedAt:timestamp+30,notBefore:timestamp+30+3*86400});
 assert(f.calls.every(x=>x.revision===merchant.revision));
});
test('rejects wrong merchant, mismatched provider entities, refund, cancelled or under-cap mandate',async()=>{
 const fx=fixture(),p=await fx.api.create(base);
 await assert.rejects(fx.api.verify(p,{...merchant,revision:'different-merchant'}));assert.equal(fx.calls.length,1);
 for(const [resource,edit] of [
  ['invoice',{paid_at:timestamp+9000}],['invoice',{amount_paid:500}],['payment',{order_id:'order_Other11'}],['payment',{invoice_id:null}],
  ['payment',{customer_id:'cust_Other11'}],['payment',{amount_refunded:200}],['payment',{captured:false}],['payment',{method:'card'}],
  ['token',{recurring_details:{status:'cancelled'}}],['token',{max_amount:200}],['token',{expired_at:timestamp+86400}],
 ] as const){
  const f=fixture(),pending=await f.api.create(base);f.pay();Object.assign(f.overrides[resource],edit);
  await assert.rejects(f.api.verify(pending,merchant));
 }
});
test('missing linked token stays pending; never guesses it from the customer',async()=>{
 const f=fixture(),p=await f.api.create(base);f.pay();Object.assign(f.overrides.payment,{token_id:null});
 assert.deepEqual(await f.api.verify(p,merchant),{status:'PENDING'});
 assert(!f.calls.some(x=>x.path.startsWith('customers/')));
});
