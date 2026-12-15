import {StagedRazorpayTrialDebit} from './trial-razorpay-debit-staging';
import {planTrialFirstDebit,trialFirstDebitCycleKey,type TrialFirstDebit} from './trial-first-debit-policy';
import {TrialCollectionLedger} from './trial-collection-ledger';

export type DebitContext=Omit<TrialFirstDebit,'notice'|'now'>&{
 merchantRevision:string; customerId:string; email:string; contact:string; debitAt:number;
 orderRef?:string; noticeRef?:string; noticeClaimed:boolean;
};
type Transport=ConstructorParameters<typeof StagedRazorpayTrialDebit>[0];
type VerifiedOrder=
 | {state:'DELIVERY_VERIFIED';orderRef:string;noticeRef:string;deliveredAt:number}
 | {state:'SETTLED_VERIFIED';orderRef:string;paymentRef:string;amountPaise:number}
 | {state:'UNKNOWN'};
type Dependencies={
 ledger:TrialCollectionLedger;
 clock:()=>number;
 // Select unresolved, uncancelled work plus unresolved claimed rows even if cancelled.
 // Bind each read / transport to its exact merchant revision; never fall back.
 candidates:(limit:number,after?:string)=>Promise<{rows:DebitContext[];next?:string}>;
 transport:(merchantRevision:string)=>Transport|undefined;
 reconcile:(row:DebitContext)=>Promise<VerifiedOrder>;
};
const MAX_BATCH=100;
const validRef=(s:unknown,prefix:string)=>typeof s==='string'&&new RegExp('^'+prefix+'_[A-Za-z0-9]{6,60}$').test(s);

/** One bounded sweep; never sleeps, runs timers, retries POSTs, or opens its own network.
 * Keep exact planned second policy fail-closed until actual provider validity window is proven.
 * The caller owns polling and pagination; an absent worker at the scheduled time never
 * submits a retroactive charge. Administrative review is needed to re-notify.
 */
export class TrialCollectionSweep{
 private readonly d:Dependencies;
 constructor(d:Dependencies){this.d=d;}
 async run(limit=25,after?:string){
  if(!Number.isInteger(limit)||limit<1||limit>MAX_BATCH)throw new Error('Invalid trial billing sweep size');
  const batch=await this.d.candidates(limit,after);
  if(batch.rows.length>limit)throw new Error('Candidate source exceeded sweep bound');
  const outcomes=[] as Array<{cycleKey:string;outcome:string}>;
  for(const row of batch.rows){
   let cycleKey:string;
   try{cycleKey=trialFirstDebitCycleKey(row.tenantId,row.trialId);}catch{continue;}
   try{outcomes.push({cycleKey,outcome:await this.handle(row,cycleKey)});}
   catch{outcomes.push({cycleKey,outcome:'REVIEW_ONLY'});}
  }
  return {outcomes,next:batch.next};
 }
 private async reconcile(row:DebitContext){
  const evidence=await this.d.reconcile(row);
  if(evidence.state==='SETTLED_VERIFIED'&&evidence.orderRef===row.orderRef&&evidence.amountPaise===row.amountPaise&&validRef(evidence.paymentRef,'pay')){
   return await this.d.ledger.recordVerifiedSettlement(row,evidence.orderRef,evidence.paymentRef,evidence.amountPaise)?'SETTLED':'REVIEW_ONLY';
  }
  // Ambiguous notice create without persisted order is never reconstructed by guessing refs.
  return 'RECONCILE_ONLY';
 }
 private async handle(row:DebitContext,cycleKey:string){
  if(row.attempt==='CLAIMED'||row.attempt==='UNKNOWN')return this.reconcile(row);
  const now=this.d.clock();
  const gate=planTrialFirstDebit({...row,now});
  if(gate.state!=='NEEDS_NOTICE') return gate.state;
  if(!Number.isSafeInteger(row.debitAt)||row.debitAt>253402300799)return 'BLOCKED';
  if(row.debitAt<now)return 'MISSED_REVIEW';
  const transport=this.d.transport(row.merchantRevision);
  if(!transport)return 'BLOCKED';
  // Recheck durable cancel flag and merchant/amount/order matches during the SQL claim.
  const client=new StagedRazorpayTrialDebit(transport,async claim=>{
   if(claim.cycleKey!==cycleKey)return false;
   if(claim.stage==='NOTICE')return this.d.ledger.claimNotice(row);
   if(claim.orderId!==row.orderRef||!row.orderRef||!row.mandate)return false;
   return this.d.ledger.claimDebit(row,row.orderRef,row.mandate.id,row.amountPaise);
  },this.d.clock);
  if(!row.noticeClaimed){
   if(row.orderRef||row.noticeRef)return 'REVIEW_ONLY';
   if(row.debitAt-now<86400)return 'MISSED_REVIEW';
   const result=await client.createNotice(row);
   if(result.state!=='NOTICE_REQUESTED')return result.state;
   return await this.d.ledger.recordNotice(row,result.orderId,result.notificationId)?'NOTICE_REQUESTED':'RECONCILE_ONLY';
  }
  if(!validRef(row.orderRef,'order')||!validRef(row.noticeRef,'notification'))return 'RECONCILE_ONLY';
  if(row.debitAt>now)return 'WAIT';
  const evidence=await this.d.reconcile(row);
  if(evidence.state!=='DELIVERY_VERIFIED'||typeof row.orderRef!=='string'||typeof row.noticeRef!=='string'||
     evidence.orderRef!==row.orderRef||evidence.noticeRef!==row.noticeRef)return 'RECONCILE_ONLY';
  if(!await this.d.ledger.recordVerifiedDelivery(row,row.orderRef,row.noticeRef,evidence.deliveredAt))return 'RECONCILE_ONLY';
  const result=await client.submitDebit(row,row.orderRef,row.noticeRef);
  // Provider submit response is NOT settlement. A later read can safely reconcile.
  return result.state==='SUBMITTED'?'SUBMITTED_PENDING_SETTLEMENT':result.state;
 }
}
