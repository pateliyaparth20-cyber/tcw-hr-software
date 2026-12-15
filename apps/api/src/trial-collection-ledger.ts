/** Durable compare-and-set operations for the first recurring debit.
 * Not wired to any route/runner. Only verified server-side evidence may be
 * passed here; a provider POST is allowed only to the worker winning a claim.
 * Claims do not expire; an uncertain provider outcome is reconciled read-only.
 */
type Sql = (query:string,...args:unknown[])=>Promise<number>;
type Cycle = {tenantId:string;trialId:string;merchantRevision:string};
export class TrialCollectionLedger {
 private readonly exec:Sql;
 constructor(exec:Sql){this.exec=exec;}
 private write(c:Cycle,statement:string,...args:unknown[]){
  return this.exec(statement,c.tenantId,c.trialId,c.merchantRevision,...args).then(n=>n===1);
 }
 claimNotice(c:Cycle){
  return this.write(c,`UPDATE trial_collection_cycles SET notice_claimed_at=clock_timestamp()
    WHERE tenant_id=$1::uuid AND trial_id=$2::uuid AND merchant_revision=$3::uuid
      AND cancelled_at IS NULL AND notice_claimed_at IS NULL
      AND planned_at >= floor(extract(epoch FROM clock_timestamp()))::bigint + 86400`);
 }
 recordNotice(c:Cycle,orderRef:string,noticeRef:string){
  return this.write(c,`UPDATE trial_collection_cycles SET order_ref=$4, notice_ref=$5
    WHERE tenant_id=$1::uuid AND trial_id=$2::uuid AND merchant_revision=$3::uuid
      AND notice_claimed_at IS NOT NULL AND (order_ref IS NULL OR (order_ref=$4 AND notice_ref=$5))`,orderRef,noticeRef);
 }
 recordVerifiedDelivery(c:Cycle,orderRef:string,noticeRef:string,deliveredAt:number){
  if(!Number.isSafeInteger(deliveredAt)) return Promise.resolve(false);
  return this.write(c,`UPDATE trial_collection_cycles SET delivered_at=$6::bigint
    WHERE tenant_id=$1::uuid AND trial_id=$2::uuid AND merchant_revision=$3::uuid
      AND order_ref=$4 AND notice_ref=$5 AND $6::bigint BETWEEN authorized_at AND planned_at - 86400
      AND $6::bigint <= floor(extract(epoch FROM clock_timestamp()))::bigint
      AND (delivered_at IS NULL OR delivered_at=$6::bigint)`,orderRef,noticeRef,deliveredAt);
 }
 claimDebit(c:Cycle,orderRef:string,mandateRef:string,amountPaise:number){
  if(!Number.isSafeInteger(amountPaise)||amountPaise<100||amountPaise>2147483647) return Promise.resolve(false);
  return this.write(c,`UPDATE trial_collection_cycles SET debit_claimed_at=clock_timestamp()
    WHERE tenant_id=$1::uuid AND trial_id=$2::uuid AND merchant_revision=$3::uuid
      AND cancelled_at IS NULL AND debit_claimed_at IS NULL AND delivered_at IS NOT NULL
      AND order_ref=$4 AND mandate_ref=$5 AND amount_paise=$6::integer
      AND planned_at=floor(extract(epoch FROM clock_timestamp()))::bigint`,orderRef,mandateRef,amountPaise);
 }
 cancel(c:Cycle){
  return this.write(c,`UPDATE trial_collection_cycles SET cancelled_at=COALESCE(cancelled_at,clock_timestamp())
    WHERE tenant_id=$1::uuid AND trial_id=$2::uuid AND merchant_revision=$3::uuid`);
 }
 recordVerifiedSettlement(c:Cycle,orderRef:string,paymentRef:string,amountPaise:number){
  if(!Number.isSafeInteger(amountPaise)||amountPaise<100||amountPaise>2147483647) return Promise.resolve(false);
  return this.write(c,`UPDATE trial_collection_cycles SET payment_ref=$5, settled_at=COALESCE(settled_at,clock_timestamp())
    WHERE tenant_id=$1::uuid AND trial_id=$2::uuid AND merchant_revision=$3::uuid
      AND debit_claimed_at IS NOT NULL AND order_ref=$4 AND amount_paise=$6::integer
      AND (payment_ref IS NULL OR payment_ref=$5)`,orderRef,paymentRef,amountPaise);
 }
}
