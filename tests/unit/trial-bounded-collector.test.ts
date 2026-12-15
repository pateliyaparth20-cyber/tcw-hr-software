import {trialDebitWindow,collectVerifiedTrialDebit,claimBoundedTrialDebit,type Approval,type Hooks} from '../../apps/api/src/trial-bounded-collector';
import assert from 'node:assert/strict';
import test from 'node:test';
type Transact=Parameters<typeof claimBoundedTrialDebit>[0];

test('verified first-debit window, reconciliation and cancellation rules',async()=>{
const at=2000000,n={merchantRevision:'r1',orderRef:'order_123456',mandateRef:'token_123456',amountPaise:177000,
 authorizedAt:at-259200,deliveredAt:at-86400,paymentAfter:at};
const a:Approval={...n,proof:'VERIFIED_MERCHANT_WINDOW',notAfter:at+500};
assert.equal(trialDebitWindow(n,undefined),undefined);
assert.equal(trialDebitWindow(n,{...a,merchantRevision:'r2'}),undefined);
assert.deepEqual(trialDebitWindow(n,a),{first:at+1,last:at+60});
assert.deepEqual(trialDebitWindow({...n,deliveredAt:n.deliveredAt+30},a),{first:at+30,last:at+60});
assert.equal(trialDebitWindow(n,{...a,notAfter:at}),undefined);
let clock=at,cancel=false,claimed=false,posts=0,fail=false,cancelAfterClaim=false,expireAfterClaim=false;
const hooks:Hooks={clock:()=>clock,readVerified:async()=>({notice:n,approval:a}),
 claim:async()=>{if(cancel||claimed)return false;claimed=true;if(cancelAfterClaim)cancel=true;if(expireAfterClaim)clock=at+61;return true;},
 pendingCancellation:async()=>cancel,
 submit:async()=>{posts++;if(fail)throw Error('ambiguous');return {orderRef:n.orderRef,paymentRef:'pay_123456'};}};
assert.equal(await collectVerifiedTrialDebit(hooks),'BLOCKED');
clock=at+61;assert.equal(await collectVerifiedTrialDebit(hooks),'BLOCKED');
clock=at+1;cancel=true;assert.equal(await collectVerifiedTrialDebit(hooks),'RECONCILE_ONLY');
cancel=false;cancelAfterClaim=true;assert.equal(await collectVerifiedTrialDebit(hooks),'RECONCILE_ONLY');
cancel=false;cancelAfterClaim=false;claimed=false;expireAfterClaim=true;assert.equal(await collectVerifiedTrialDebit(hooks),'RECONCILE_ONLY');
assert.equal(posts,0);
claimed=false;expireAfterClaim=false;clock=at+60;fail=true;assert.equal(await collectVerifiedTrialDebit(hooks),'RECONCILE_ONLY');
assert.equal(await collectVerifiedTrialDebit(hooks),'RECONCILE_ONLY');assert.equal(posts,1);
claimed=false;fail=false;assert.deepEqual((await Promise.all([collectVerifiedTrialDebit(hooks),collectVerifiedTrialDebit(hooks)])).sort(),
['RECONCILE_ONLY','SUBMITTED_PENDING_SETTLEMENT']);assert.equal(posts,2);
let step=0,intent=false;
const transact:Transact=async (fn,isolation)=>{
 assert.equal(isolation,'ReadCommitted');
 return fn({query:async sql=>{assert.equal(step++,0);assert.match(sql,/FOR UPDATE/);intent=true;return [{}];},
 exec:async sql=>{assert.equal(step++,1);assert.match(sql,/NOT EXISTS \(SELECT 1 FROM trial_signup_cancellations/);return intent?0:1;}});
};
assert.equal(await claimBoundedTrialDebit(transact,'t','r',n,{first:at+1,last:at+60}),false);
assert.equal(step,2);
console.log('23 assertions passed');
});
