/**
 * Razorpay's decoupled flow specifies payment_after as a lower bound and
 * at least 24h after PDN. It does NOT publish an upper validity bound here:
 * https://razorpay.com/docs/api/payments/recurring-payments/upi/create-subsequent-payments
 * Therefore the caller must supply a verified merchant/order-specific bound.
 * 60 seconds is a TCW safety cap, not a Razorpay guarantee.
 */
const safetySeconds=60;
const isTime=(n:number)=>Number.isSafeInteger(n)&&n>0&&n<=253402300799;
type Scope={merchantRevision:string;orderRef:string;mandateRef:string;amountPaise:number};
export type Notice=Scope&{authorizedAt:number;deliveredAt:number;paymentAfter:number};
export type Approval=Scope&{proof:'VERIFIED_MERCHANT_WINDOW';paymentAfter:number;notAfter:number};
export function trialDebitWindow(n:Notice,a:Approval|undefined){
 if(!a||a.proof!=='VERIFIED_MERCHANT_WINDOW'||a.merchantRevision!==n.merchantRevision||
    a.orderRef!==n.orderRef||a.mandateRef!==n.mandateRef||a.amountPaise!==n.amountPaise||
    a.paymentAfter!==n.paymentAfter||!Number.isSafeInteger(n.amountPaise)||n.amountPaise<100||
    ![n.authorizedAt,n.deliveredAt,n.paymentAfter,a.notAfter].every(isTime)||n.deliveredAt<n.authorizedAt)return;
 const first=Math.max(n.authorizedAt+259200,n.deliveredAt+86400,n.paymentAfter+1);
 const last=Math.min(a.notAfter,n.paymentAfter+safetySeconds);
 if(first<=last)return {first,last};
}
export type Hooks={
 clock:()=>number;
 readVerified:()=>Promise<{notice:Notice;approval?:Approval}|undefined>;
 // Must be an atomic, durable SQL claim that fails for cancelled or already
 // claimed cycles and binds the same merchant, order, mandate and amount.
 claim:(notice:Notice,window:{first:number;last:number})=>Promise<boolean>;
 // Last local cancellation check. It can detect a cancellation after claim,
 // but a network request already dispatched cannot be recalled by this function.
 pendingCancellation:(notice:Notice)=>Promise<boolean>;
 submit:(notice:Notice)=>Promise<{orderRef:string;paymentRef:string}>;
};
export async function collectVerifiedTrialDebit(h:Hooks){
 let evidence,window;
 try{
  evidence=await h.readVerified();
  if(!evidence)return 'BLOCKED' as const;
  window=trialDebitWindow(evidence.notice,evidence.approval);
 }catch{return 'BLOCKED' as const;}
 const eligible=()=>{const now=h.clock();return window&&isTime(now)&&now>=window.first&&now<=window.last;};
 if(!window||!eligible())return 'BLOCKED' as const;
 try{
  if(!await h.claim(evidence.notice,window))return 'RECONCILE_ONLY' as const;
  if(await h.pendingCancellation(evidence.notice)||!eligible())return 'RECONCILE_ONLY' as const;
  const response=await h.submit(evidence.notice);
  return response.orderRef===evidence.notice.orderRef&&/^pay_[A-Za-z0-9]{6,60}$/.test(response.paymentRef)
    ?'SUBMITTED_PENDING_SETTLEMENT' as const:'RECONCILE_ONLY' as const;
 }catch{return 'RECONCILE_ONLY' as const;}
}

/** Deployment contract: ReadCommitted DB transaction, tenant lock first.
 * tenant row and cancellation intent must be locked/written in this order by
 * the owner path, too. trialId is the immutable signup registration UUID.
 */
type DbTransaction={
 query:(sql:string,...args:unknown[])=>Promise<unknown[]>;
 exec:(sql:string,...args:unknown[])=>Promise<number>;
};
type Transact=<T>(fn:(tx:DbTransaction)=>Promise<T>,isolation:'ReadCommitted')=>Promise<T>;
export async function claimBoundedTrialDebit(transact:Transact,tenantId:string,trialId:string,
 n:Notice,window:{first:number;last:number}){
 if(!isTime(window.first)||!isTime(window.last)||window.first>window.last||
    window.first<=n.paymentAfter||window.last>n.paymentAfter+safetySeconds)return false;
 return transact(async tx=>{
  if((await tx.query('SELECT id FROM tenants WHERE id=$1::uuid FOR UPDATE',tenantId)).length!==1)return false;
  const count=await tx.exec(`UPDATE trial_collection_cycles AS c SET debit_claimed_at=clock_timestamp()
   WHERE c.tenant_id=$1::uuid AND c.trial_id=$2::uuid AND c.merchant_revision=$3::uuid
    AND c.cancelled_at IS NULL AND c.debit_claimed_at IS NULL
    AND c.order_ref=$4 AND c.mandate_ref=$5 AND c.amount_paise=$6::integer
    AND c.planned_at=$7::bigint AND c.delivered_at=$8::bigint AND c.authorized_at=$9::bigint
    AND floor(extract(epoch FROM clock_timestamp()))::bigint BETWEEN
      GREATEST($10::bigint,c.planned_at+1,c.authorized_at+259200,c.delivered_at+86400) AND $11::bigint
    AND EXISTS (SELECT 1 FROM trial_signup_registration AS r JOIN tenants AS t ON t.id=r.tenant_id
       WHERE (r.id,r.tenant_id,r.gateway_revision)=(c.trial_id,c.tenant_id,c.merchant_revision)
         AND r.state='VERIFIED' AND r.amount_paise=c.amount_paise AND r.authorized_at=c.authorized_at
         AND r.first_debit_floor<=c.planned_at AND t.plan=r.plan AND t.status IN ('TRIAL','EXPIRED')
         AND floor(extract(epoch FROM t."expiresAt"))::bigint=r.first_debit_floor)
    AND NOT EXISTS (SELECT 1 FROM trial_signup_cancellations AS x
       WHERE x.tenant_id=c.tenant_id AND x.registration_id=c.trial_id)`,
   tenantId,trialId,n.merchantRevision,n.orderRef,n.mandateRef,n.amountPaise,n.paymentAfter,n.deliveredAt,n.authorizedAt,
   window.first,window.last);
  return count===1;
 },'ReadCommitted');
}

