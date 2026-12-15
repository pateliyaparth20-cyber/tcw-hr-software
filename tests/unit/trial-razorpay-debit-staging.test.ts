import assert from 'node:assert/strict';
import test from 'node:test';
import {StagedRazorpayTrialDebit} from '../../apps/api/src/trial-razorpay-debit-staging';
import {TRIAL_SECONDS,type TrialFirstDebit} from '../../apps/api/src/trial-first-debit-policy';

const authorizedAt=1800000000,debitAt=authorizedAt+TRIAL_SECONDS;
const tokenId='token_Fixture001',orderId='order_Fixture001',notificationId='notification_Fixture001';
const input={tenantId:'tenant',trialId:'trial',amountPaise:19900,cancelled:false,attempt:'NONE' as TrialFirstDebit['attempt'],
 mandate:{status:'ACTIVE' as const,verified:true,id:tokenId,authorizedAt},
 consent:{explicit:true,mandateId:tokenId,amountPaise:19900,currency:'INR' as const},
 customerId:'cust_Fixture001',email:'fixture@example.test',contact:'+919000000123',debitAt};
function setup(){
 let now=authorizedAt,order:any,token:any={id:tokenId,method:'upi',recurring:true,recurring_details:{status:'confirmed'},expired_at:debitAt+60},timeout=false;
 const logs:any[]=[],claims=new Set<string>();
 const c=new StagedRazorpayTrialDebit(async req=>{
  logs.push(req);
  if(req.path.endsWith('/tokens'))return {items:[token]};
  if(req.method==='POST'&&req.path==='/orders'){
   const body=req.body!,n=body.notification as object;
   order={entity:'order',id:orderId,receipt:body.receipt,amount:body.amount,amount_paid:0,amount_due:body.amount,currency:'INR',status:'created',attempts:0,notification:{...n,id:notificationId}};
   return order;
  }
  if(req.method==='GET'&&req.path==='/orders/'+orderId)return order;
  if(timeout)throw new Error('synthetic timeout');
  return {razorpay_payment_id:'pay_Fixture001',razorpay_order_id:orderId};
 },async ({stage,cycleKey})=>{const key=stage+cycleKey;if(claims.has(key))return false;claims.add(key);return true;},()=>now);
 return {c,logs,claims,setNow:(x:number)=>{now=x},setTimeout:()=>{timeout=true},setToken:(x:any)=>{token=x},
  updateNotice:(x:any)=>{Object.assign(order.notification,x)},updateOrder:(x:any)=>{Object.assign(order,x)}};
}
test('creates one matching decoupled notice order and no payment',async()=>{
 const f=setup(),r=await f.c.createNotice(input);assert.equal(r.state,'NOTICE_REQUESTED');
 assert.equal(f.logs[1].path,'/orders');assert.equal(f.logs[1].body.payment_capture,true);
 assert.deepEqual(f.logs[1].body.notification,{token_id:tokenId,payment_after:debitAt});
 assert.equal((await f.c.createNotice(input)).state,'RECONCILE_ONLY');
 assert.equal(f.logs.filter(r=>r.method==='POST').length,1);
});
test('requires delivered PDN, full wait, exact order, current valid token, no cancellation',async()=>{
 const f=setup();await f.c.createNotice(input);f.setNow(debitAt);
 assert.equal((await f.c.submitDebit(input,orderId,notificationId)).state,'BLOCKED');
 f.updateNotice({status:'delivered',delivered_at:debitAt-86400+1});
 assert.equal((await f.c.submitDebit(input,orderId,notificationId)).state,'BLOCKED');
 f.updateNotice({delivered_at:debitAt-86400});f.updateOrder({attempts:1});
 assert.equal((await f.c.submitDebit(input,orderId,notificationId)).state,'BLOCKED');
 f.updateOrder({attempts:0});
 assert.equal((await f.c.submitDebit({...input,cancelled:true},orderId,notificationId)).state,'BLOCKED');
 f.setToken({id:tokenId,method:'upi',recurring:true,recurring_details:{status:'confirmed'}});
 assert.equal((await f.c.submitDebit(input,orderId,notificationId)).state,'BLOCKED');
 assert.equal(f.logs.filter(r=>r.method==='POST').length,1);
});
test('submits only at notified instant, never interprets accepted response as paid',async()=>{
 const f=setup();await f.c.createNotice(input);f.updateNotice({status:'delivered',delivered_at:debitAt-86400});f.setNow(debitAt-1);
 assert.equal((await f.c.submitDebit(input,orderId,notificationId)).state,'BLOCKED');f.setNow(debitAt);
 assert.deepEqual(await f.c.submitDebit(input,orderId,notificationId),{state:'SUBMITTED',paymentId:'pay_Fixture001'});
 assert.deepEqual(f.logs.at(-1).body,{email:input.email,contact:input.contact,amount:19900,currency:'INR',order_id:orderId,customer_id:input.customerId,token:tokenId,recurring:true,method:'upi'});
 assert.equal((await f.c.submitDebit(input,orderId,notificationId)).state,'RECONCILE_ONLY');
});
test('ambiguous debit timeout never causes a second POST',async()=>{
 const f=setup();await f.c.createNotice(input);f.updateNotice({status:'delivered',delivered_at:debitAt-86400});f.setNow(debitAt);f.setTimeout();
 assert.equal((await f.c.submitDebit(input,orderId,notificationId)).state,'RECONCILE_ONLY');
 assert.equal((await f.c.submitDebit(input,orderId,notificationId)).state,'RECONCILE_ONLY');
 assert.equal(f.logs.filter(r=>r.path==='/payments/create/recurring').length,1);
});
