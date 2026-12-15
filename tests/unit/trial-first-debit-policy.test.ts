import assert from 'node:assert/strict';
import test from 'node:test';
import {planTrialFirstDebit,trialFirstDebitCycleKey,TRIAL_SECONDS,MIN_PRE_DEBIT_NOTICE_SECONDS,type TrialFirstDebit} from '../../apps/api/src/trial-first-debit-policy';

const auth=1800000000, due=auth+TRIAL_SECONDS;
const key=trialFirstDebitCycleKey('tenant','trial');
const fixture:TrialFirstDebit={
 tenantId:'tenant',trialId:'trial',amountPaise:19900,now:due,cancelled:false,attempt:'NONE',
 mandate:{status:'ACTIVE',verified:true,id:'sub_test',authorizedAt:auth},
 consent:{explicit:true,mandateId:'sub_test',amountPaise:19900,currency:'INR'},
 notice:{source:'VERIFIED_ISSUER',cycleKey:key,mandateId:'sub_test',amountPaise:19900,currency:'INR',sentAt:due-MIN_PRE_DEBIT_NOTICE_SECONDS,debitAt:due},
};
test('72h from verified authorization and 24h from actual issuer notice are both required',()=>{
 assert.equal(planTrialFirstDebit({...fixture,now:due-1}).state,'WAIT');
 assert.equal(planTrialFirstDebit({...fixture,notice:{...fixture.notice!,sentAt:fixture.notice!.sentAt+1}}).eligibleAt,due+1);
 assert.equal(planTrialFirstDebit({...fixture,notice:{...fixture.notice!,debitAt:due-1}}).state,'NEEDS_NOTICE');
 assert.equal(planTrialFirstDebit(fixture).mayRequestDebit,true);
 assert.equal(planTrialFirstDebit({...fixture,now:due+1}).state,'NEEDS_NOTICE');
});
test('no debit with unverified, missing or mismatched evidence or explicit consent',()=>{
 for(const x of [{mandate:{...fixture.mandate!,verified:false}},{mandate:{...fixture.mandate!,status:'PAUSED' as const}},
    {consent:undefined},{consent:{...fixture.consent!,explicit:false}},{amountPaise:20000},
    {notice:undefined},{notice:{...fixture.notice!,cycleKey:'other'}},{notice:{...fixture.notice!,sentAt:due+1}}]){
  assert.equal(planTrialFirstDebit({...fixture,...x}).mayRequestDebit,false);
 }
});
test('cancellation blocks new debits and ambiguous timeouts only allow reconciliation',()=>{
 assert.equal(planTrialFirstDebit({...fixture,cancelled:true}).state,'CANCELLED');
 assert.equal(planTrialFirstDebit({...fixture,mandate:{...fixture.mandate!,status:'REVOKED'}}).state,'CANCELLED');
 for(const attempt of ['CLAIMED','UNKNOWN'] as const)
  assert.equal(planTrialFirstDebit({...fixture,cancelled:true,attempt}).state,'RECONCILE_ONLY');
 assert.equal(planTrialFirstDebit({...fixture,attempt:'SETTLED'}).mayRequestDebit,false);
 assert.equal(planTrialFirstDebit({...fixture,attempt:'DEFINITELY_NOT_DEBITED'}).mayRequestDebit,false);
});
test('stable cycle identity is tenant-scoped and does not use mandate or amount',()=>{
 assert.equal(planTrialFirstDebit({...fixture,amountPaise:1,mandate:{...fixture.mandate!,id:'replacement'}}).cycleKey,key);
 assert.notEqual(trialFirstDebitCycleKey('tenant2','trial'),key);
 assert.notEqual(trialFirstDebitCycleKey('tenant','trial2'),key);
 assert.throws(()=>trialFirstDebitCycleKey('tenant:trial','a'));
});
