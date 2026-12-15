import assert from 'node:assert/strict';
import {test} from 'node:test';
import {trialRegistrationWebhook,type TrialRegistrationWebhookStore} from '../../apps/api/src/trial-registration-webhook';
import type {PendingTrialRegistration} from '../../apps/api/src/trial-razorpay-registration';

const revision='d82fe389-34bd-4121-8ab1-4ad8aca59b8b', at=1797338400;
const registration:PendingTrialRegistration={mode:'LIVE',revision,invoiceId:'inv_Trial000',orderId:'order_Trial000',customerId:'cust_Trial000',
 reference:'TCWTRIAL-abc123',checkoutUrl:'',expiresAt:at+900,requestedAt:at,mandateExpiresAt:at+365*86400,recurringPaise:177000,cycle:'MONTHLY'};
const event={event:'invoice.paid',payload:{invoice:{entity:{id:registration.invoiceId,order_id:registration.orderId,payment_id:'pay_Trial000'}}}};
function fixture(){
 let matches=0,commits=0,stored=false;
 const calls:string[]=[];
 const overrides={invoice:{},payment:{},token:{}};
 const store:TrialRegistrationWebhookStore={
  async findByInvoice(r,i){matches++;return r===revision&&i===registration.invoiceId?{reservationId:'one',registration}:null;},
  async recordVerified(c,p){assert.equal(c.reservationId,'one');assert.equal(p.authorizationPaise,200);assert.equal(p.notBefore,at+30+3*86400);
   if(stored)return 'already-recorded';stored=true;commits++;return 'recorded';}
 };
 const hook=trialRegistrationWebhook(store,async r=>async (r2,path,body)=>{
  assert.equal(r,revision);assert.equal(r2,revision);assert.equal(body,undefined);
  calls.push(path);
  if(path==='invoices/inv_Trial000')return {id:registration.invoiceId,order_id:registration.orderId,customer_id:registration.customerId,
   amount:200,currency:'INR',receipt:registration.reference,status:'paid',amount_paid:200,amount_due:0,paid_at:at+30,payment_id:'pay_Trial000',...overrides.invoice};
  if(path==='payments/pay_Trial000')return {id:'pay_Trial000',order_id:registration.orderId,invoice_id:registration.invoiceId,
   customer_id:registration.customerId,method:'upi',currency:'INR',amount:200,captured:true,status:'captured',amount_refunded:0,token_id:'token_Trial000',...overrides.payment};
  if(path==='customers/cust_Trial000/tokens/token_Trial000')return {id:'token_Trial000',method:'upi',recurring:true,
   recurring_details:{status:'confirmed'},expired_at:registration.mandateExpiresAt,max_amount:registration.recurringPaise,...overrides.token};
  assert.fail('Unexpected provider call');
 },()=>at+60);
 return {hook,calls,overrides,matches:()=>matches,commits:()=>commits};
}
test('signed ingress handler ignores test, unrelated events and invoices for other merchants',async()=>{
 const f=fixture();
 assert.equal(await f.hook(event,revision,'TEST'),'unmatched');
 assert.equal(await f.hook({...event,event:'payment.authorized'},revision,'LIVE'),'unmatched');
 assert.equal(f.matches(),0);
 assert.equal(await f.hook(event,'another-revision','LIVE'),'unmatched');
 assert.equal(f.calls.length,0);
});
test('successful notification fetches authoritative provider records; replay commits once',async()=>{
 const f=fixture();
 assert.equal(await f.hook(event,revision,'LIVE'),'handled');
 assert.equal(await f.hook(event,revision,'LIVE'),'handled');
 assert.equal(f.calls.length,6);
 assert.equal(f.commits(),1);
});
test('wrong amount or wrong callback identity never commits evidence',async()=>{
 const f=fixture();
 const wrongEvent={event:'payment.captured',payload:{payment:{entity:{id:'pay_NotOurs',invoice_id:registration.invoiceId,order_id:registration.orderId}}}};
 assert.equal(await f.hook(wrongEvent,revision,'LIVE'),'pending');assert.equal(f.commits(),0);
 f.overrides.invoice={amount:500};
 await assert.rejects(f.hook(event,revision,'LIVE'),/invoice did not match/);assert.equal(f.commits(),0);
});
test('missing linked mandate is pending and safe to retry',async()=>{
 const f=fixture();
 f.overrides.payment={token_id:null};
 assert.equal(await f.hook(event,revision,'LIVE'),'pending');assert.equal(f.commits(),0);
 f.overrides.payment={};
 assert.equal(await f.hook(event,revision,'LIVE'),'handled');assert.equal(f.commits(),1);
});
