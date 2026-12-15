/** Pure gate only: never schedules provider work or verifies evidence itself.
 * Times are Unix seconds from verified server/provider records, not browser input. */
export const TRIAL_SECONDS=72*60*60;
export const MIN_PRE_DEBIT_NOTICE_SECONDS=24*60*60;
type VerifiedMandate={status:'ACTIVE'|'PENDING'|'PAUSED'|'REVOKED';verified:boolean;id:string;authorizedAt:number};
type VerifiedConsent={explicit:boolean;mandateId:string;amountPaise:number;currency:'INR'};
type IssuerNotice={source:'VERIFIED_ISSUER';cycleKey:string;mandateId:string;amountPaise:number;currency:'INR';sentAt:number;debitAt:number};
export type TrialFirstDebit={
 tenantId:string;trialId:string;amountPaise:number;now:number;
 cancelled:boolean;mandate?:VerifiedMandate;consent?:VerifiedConsent;notice?:IssuerNotice;
 attempt:'NONE'|'CLAIMED'|'UNKNOWN'|'SETTLED'|'DEFINITELY_NOT_DEBITED';
};
const timestamp=(n:number)=>Number.isSafeInteger(n)&&n>0&&n<=253402300799;
const scope=(v:string)=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v);
export function trialFirstDebitCycleKey(tenantId:string,trialId:string){
 if(!scope(tenantId)||!scope(trialId))throw new Error('Invalid trial cycle scope');
 return 'trial-first-debit:'+tenantId+':'+trialId;
}
export function planTrialFirstDebit(input:TrialFirstDebit){
 const {tenantId,trialId,now,amountPaise,mandate,consent,notice,attempt}=input;
 const cycleKey=trialFirstDebitCycleKey(tenantId,trialId);
 const decision=(state:'RECONCILE_ONLY'|'CANCELLED'|'SETTLED'|'REVIEW_NOT_DEBITED'|'BLOCKED'|'NEEDS_NOTICE'|'WAIT'|'READY',eligibleAt?:number)=>
  ({cycleKey,state,eligibleAt,mayRequestDebit:state==='READY'});
 // Ambiguous sends must still be reconciled after cancellation, never retried.
 if(attempt==='CLAIMED'||attempt==='UNKNOWN')return decision('RECONCILE_ONLY');
 if(input.cancelled!==false||mandate?.status==='REVOKED')return decision('CANCELLED');
 if(attempt==='SETTLED')return decision('SETTLED');
 if(attempt==='DEFINITELY_NOT_DEBITED')return decision('REVIEW_NOT_DEBITED');
 if(attempt!=='NONE'||!timestamp(now)||!Number.isSafeInteger(amountPaise)||amountPaise<=0||
    mandate?.verified!==true||mandate.status!=='ACTIVE'||!scope(mandate.id)||
    !timestamp(mandate.authorizedAt)||mandate.authorizedAt>now||
    consent?.explicit!==true||consent.mandateId!==mandate.id||
    consent.amountPaise!==amountPaise||consent.currency!=='INR')return decision('BLOCKED');
 const trialEnds=mandate.authorizedAt+TRIAL_SECONDS;
 if(!notice||notice.source!=='VERIFIED_ISSUER'||notice.cycleKey!==cycleKey||notice.mandateId!==mandate.id||
    notice.amountPaise!==amountPaise||notice.currency!=='INR'||!timestamp(notice.sentAt)||
    notice.sentAt<mandate.authorizedAt||notice.sentAt>now||!timestamp(notice.debitAt))return decision('NEEDS_NOTICE',trialEnds);
 const earliest=Math.max(trialEnds,notice.sentAt+MIN_PRE_DEBIT_NOTICE_SECONDS);
 // Notice must cover the actual planned charge, not an earlier date.
 if(notice.debitAt<earliest)return decision('NEEDS_NOTICE',earliest);
 if(now<notice.debitAt)return decision('WAIT',notice.debitAt);
 if(now>notice.debitAt)return decision('NEEDS_NOTICE',now);
 return decision('READY',notice.debitAt);
}
