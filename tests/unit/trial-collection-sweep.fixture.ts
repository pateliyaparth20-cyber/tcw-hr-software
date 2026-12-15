import {createHash} from 'node:crypto';
import {TrialCollectionSweep,type DebitContext} from '../../apps/api/src/trial-collection-sweep';
import {TrialCollectionLedger} from '../../apps/api/src/trial-collection-ledger';
import assert from 'node:assert/strict';
const now=2_000_000;
const row:DebitContext={tenantId:'tenant',trialId:'trial',merchantRevision:'merchant-a',amountPaise:177000,attempt:'NONE',
 cancelled:false,mandate:{verified:true,status:'ACTIVE',authorizedAt:now-300000,id:'token_123456'},consent:{explicit:true,mandateId:'token_123456',amountPaise:177000,currency:'INR'},
 customerId:'cust_123456',email:'fixture@example.com',contact:'+919876543210',debitAt:now,orderRef:'order_123456',noticeRef:'notification_123456',noticeClaimed:true};
let source=row,clock=now,claimed=false,cancelled=false,posts=0,throws=false,settle=false;
const operations=new TrialCollectionLedger(async sql=>{
 if(sql.includes('SET debit_claimed_at')){if(claimed||cancelled)return 0; claimed=true;}
 return 1;
});
const client=new TrialCollectionSweep({ledger:operations,clock:()=>clock,candidates:async()=>({rows:[source]}),
 transport:rev=>rev!=='merchant-a'?undefined:async req=>{
  if(req.method==='POST'){posts++;if(throws)throw new Error('fixture timeout');
   return {razorpay_payment_id:'pay_123456',razorpay_order_id:'order_123456'};}
  if(req.path.includes('/tokens'))return {items:[{id:'token_123456',method:'upi',recurring:true,recurring_details:{status:'confirmed'},expired_at:now+400000}]};
  return {id:'order_123456',entity:'order',status:'created',attempts:0,amount:177000,amount_due:177000,amount_paid:0,currency:'INR',
   receipt:'fd_'+createHash('sha256').update('trial-first-debit:tenant:trial').digest('hex').slice(0,37),
   notification:{id:'notification_123456',token_id:'token_123456',payment_after:now,status:'delivered',delivered_at:now-86400}};
 },
 reconcile:async()=>settle?{state:'SETTLED_VERIFIED',orderRef:'order_123456',paymentRef:'pay_123456',amountPaise:177000}:
  source.attempt==='UNKNOWN'?{state:'UNKNOWN'}:{state:'DELIVERY_VERIFIED',orderRef:'order_123456',noticeRef:'notification_123456',deliveredAt:now-86400}
 });
const run=async()=>(await client.run()).outcomes[0]?.outcome;
clock=now+1;assert.equal(await run(),'MISSED_REVIEW');assert.equal(posts,0);
clock=now;cancelled=true;assert.equal(await run(),'RECONCILE_ONLY');assert.equal(posts,0);
cancelled=false;source={...row,merchantRevision:'merchant-b'};assert.equal(await run(),'BLOCKED');
source=row;throws=true;assert.equal(await run(),'RECONCILE_ONLY');assert.equal(posts,1);
assert.equal(await run(),'RECONCILE_ONLY');assert.equal(posts,1);
source={...row,attempt:'UNKNOWN',cancelled:true};assert.equal(await run(),'RECONCILE_ONLY');assert.equal(posts,1);
settle=true;assert.equal(await run(),'SETTLED');assert.equal(posts,1);
source=row;claimed=false;throws=false;settle=false;assert.deepEqual((await Promise.all([run(),run()])).sort(),['RECONCILE_ONLY','SUBMITTED_PENDING_SETTLEMENT']);assert.equal(posts,2);
console.log('15 scheduler fixture assertions passed');
