import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {embeddedDatabase} from '../helpers/database';
import {TrialFirstCollectionStore} from '../../apps/api/src/trial-first-collection-store';
import {collectVerifiedTrialDebit,type Notice,type Approval} from '../../apps/api/src/trial-bounded-collector';

test('real SQL fences initial collection and protects against duplicate attempts',async()=>{
 const {db,pg,close}=await embeddedDatabase();
 try{
  for(const f of ['trial-signup-registration','trial-signup-cancellations','trial-collection-ledger'])
   await pg.exec(await readFile('docs/staging/'+f+'.sql','utf8'));
  const store=new TrialFirstCollectionStore(db);
  const create=async(suffix:string,settings:{future?:boolean;cancel?:boolean;wrongPlan?:boolean}={})=>{
   const wall=Math.floor(Date.now()/1000),paymentAfter=settings.future?wall+3600:wall-15,authorizedAt=paymentAfter-259200,deliveredAt=paymentAfter-90000;
   const amountPaise=177000,registrationId=randomUUID(),merchantRevision=randomUUID(),owner=randomUUID();
   const ws=await db.tenant.create({data:{name:'Fixture workspace',code:'FIXTURE-'+suffix,status:'TRIAL',plan:settings.wrongPlan?'GROWTH':'STARTER',expiresAt:new Date(paymentAfter*1000)}});
   await db.$executeRaw`INSERT INTO trial_signup_registration
     (id,tenant_id,owner_id,request_key,gateway_revision,plan,cycle,amount_paise,state,registration,invoice_id,payment_id,token_ciphertext,authorized_at,first_debit_floor,trial_receipt)
     VALUES (${registrationId}::uuid,${ws.id}::uuid,${owner}::uuid,${randomUUID()}::uuid,${merchantRevision}::uuid,'STARTER','MONTHLY',${amountPaise},
     'VERIFIED','{}'::jsonb,${'inv_'+suffix},${'pay_'+suffix},'opaque-fixture',${authorizedAt}::bigint,${paymentAfter}::bigint,${'TRIAL-'+suffix})`;
   const fence=()=>db.$transaction(async tx=>{
     await tx.$queryRaw`SELECT id FROM tenants WHERE id=${ws.id}::uuid FOR UPDATE`;
     await tx.$executeRaw`INSERT INTO trial_signup_cancellations(registration_id,tenant_id,gateway_revision,requested_by)
       VALUES (${registrationId}::uuid,${ws.id}::uuid,${merchantRevision}::uuid,${owner}::uuid)`;
   });
   if(settings.cancel)await fence(); // Cancellation may precede the first scheduled cycle.
   const mandateRef='token_'+suffix,orderRef='order_'+suffix;
   await db.$executeRaw`INSERT INTO trial_collection_cycles
     (tenant_id,trial_id,merchant_revision,amount_paise,currency,authorized_at,planned_at,consent_digest,mandate_ref,
      customer_ref,notice_claimed_at,order_ref,notice_ref,delivered_at)
     VALUES (${ws.id}::uuid,${registrationId}::uuid,${merchantRevision}::uuid,${amountPaise},'INR',
      ${authorizedAt}::bigint,${paymentAfter}::bigint,${'a'.repeat(64)},${mandateRef},${'cust_'+suffix},
      clock_timestamp(),${orderRef},${'notification_'+suffix},${deliveredAt}::bigint)`;
   const notice:Notice={merchantRevision,orderRef,mandateRef,amountPaise,authorizedAt,deliveredAt,paymentAfter};
   const approval:Approval={merchantRevision,orderRef,mandateRef,amountPaise,proof:'VERIFIED_MERCHANT_WINDOW',paymentAfter,notAfter:paymentAfter+45};
   let sends=0;
   const run=(opts:{noApproval?:boolean;cancelAfterClaim?:boolean;ambiguous?:boolean;pretendTime?:number}={})=>collectVerifiedTrialDebit({
    clock:()=>opts.pretendTime??Math.floor(Date.now()/1000),
    readVerified:async()=>({notice,approval:opts.noApproval?undefined:approval}),
    async claim(n,w){const result=await store.claim(ws.id,registrationId,n,w);if(result&&opts.cancelAfterClaim)await fence();return result;},
    pendingCancellation:()=>store.pendingCancellation(ws.id,registrationId,merchantRevision),
    async submit(){sends++;if(opts.ambiguous)throw new Error('gateway response lost');return {orderRef,paymentRef:'pay_Recurring'+suffix};},
   });
   return {run,sends:()=>sends};
  };
  const early=await create('Future1',{future:true});
  assert.equal(await early.run(),'BLOCKED');
  assert.equal(await early.run({pretendTime:Math.floor(Date.now()/1000)+3601}),'RECONCILE_ONLY');
  assert.equal(early.sends(),0);
  const cancelled=await create('Cancel1',{cancel:true});
  assert.equal(await cancelled.run(),'RECONCILE_ONLY');assert.equal(cancelled.sends(),0);
  const wrongPlan=await create('Upgrade1',{wrongPlan:true});
  assert.equal(await wrongPlan.run(),'RECONCILE_ONLY');assert.equal(wrongPlan.sends(),0);
  const race=await create('LaterCancel');
  assert.equal(await race.run({cancelAfterClaim:true}),'RECONCILE_ONLY');assert.equal(race.sends(),0);
  const ambiguous=await create('Unknown1');
  assert.equal(await ambiguous.run({noApproval:true}),'BLOCKED');
  assert.equal(await ambiguous.run({ambiguous:true}),'RECONCILE_ONLY');
  assert.equal(await ambiguous.run(),'RECONCILE_ONLY');
  assert.equal(ambiguous.sends(),1);
  const due=await create('Success1');
  assert.deepEqual((await Promise.all([due.run(),due.run()])).sort(),['RECONCILE_ONLY','SUBMITTED_PENDING_SETTLEMENT']);
  assert.equal(due.sends(),1);
  assert.equal(await db.billingCharge.count(),0);
 }finally{await close();}
});
