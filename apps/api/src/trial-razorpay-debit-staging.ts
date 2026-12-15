import {createHash} from 'node:crypto';
import {planTrialFirstDebit,type TrialFirstDebit} from './trial-first-debit-policy';

/** Staging only. Caller must inject sandbox transport and a durable compare-and-set claim.
 * No credentials, fetch, provider defaults, retry loops, or onboarding integration. */
type Transport=(req:{method:'GET'|'POST';path:string;body?:Record<string,unknown>})=>Promise<unknown>;
type Claim=(input:{stage:'NOTICE'|'DEBIT';cycleKey:string;orderId?:string})=>Promise<boolean>;
type Input=Omit<TrialFirstDebit,'notice'|'now'>&{customerId:string;email:string;contact:string;debitAt:number};
const object=(x:unknown)=>x!==null&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,any>:{};
const ts=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0&&x<=253402300799;
const id=(x:unknown,prefix:string):x is string=>typeof x==='string'&&new RegExp('^'+prefix+'_[A-Za-z0-9]{6,60}$').test(x);
const receiptFor=(cycle:string)=>'fd_'+createHash('sha256').update(cycle).digest('hex').slice(0,37);
export class StagedRazorpayTrialDebit{
 private readonly transport:Transport;
 private readonly claim:Claim;
 private readonly clock:()=>number;
 constructor(transport:Transport,claim:Claim,clock:()=>number){this.transport=transport;this.claim=claim;this.clock=clock;}
 private async confirmed(input:Input,through:number){
  if(!id(input.customerId,'cust')||!id(input.mandate?.id,'token'))return false;
  const tokens=object(await this.transport({method:'GET',path:'/customers/'+input.customerId+'/tokens'}));
  if(!Array.isArray(tokens.items))return false;
  const match=tokens.items.filter((t:unknown)=>object(t).id===input.mandate?.id);
  if(match.length!==1)return false;
  const token=object(match[0]);
  return token.method==='upi'&&token.recurring===true&&object(token.recurring_details).status==='confirmed'&&ts(token.expired_at)&&token.expired_at>through;
 }
 private validOrder(raw:unknown,input:Input,receipt:string,orderId?:string){
  const row=object(raw),n=object(row.notification);
  if(!id(row.id,'order')||(orderId!==undefined&&row.id!==orderId)||row.entity!=='order'||row.status!=='created'||row.attempts!==0||
    row.amount!==input.amountPaise||row.amount_due!==input.amountPaise||row.amount_paid!==0||row.currency!=='INR'||
    row.receipt!==receipt||n.token_id!==input.mandate?.id||n.payment_after!==input.debitAt||!id(n.id,'notification'))return;
  return {orderId:row.id,notificationId:n.id as string,notificationStatus:n.status,deliveredAt:n.delivered_at};
 }
 async createNotice(input:Input){
  const now=this.clock(),plan=planTrialFirstDebit({...input,now});
  if(plan.state!=='NEEDS_NOTICE'||input.amountPaise<100||!ts(input.debitAt)||
     input.debitAt<Math.max(plan.eligibleAt??Infinity,now+86400))return {state:'BLOCKED' as const};
  const receipt=receiptFor(plan.cycleKey);
  try{if(!await this.confirmed(input,input.debitAt))return {state:'BLOCKED' as const};}
  catch{return {state:'BLOCKED' as const};}
  try{
   if(!await this.claim({stage:'NOTICE',cycleKey:plan.cycleKey}))return {state:'RECONCILE_ONLY' as const};
   const row=this.validOrder(await this.transport({method:'POST',path:'/orders',body:{amount:input.amountPaise,currency:'INR',payment_capture:true,receipt,
    notification:{token_id:input.mandate!.id,payment_after:input.debitAt}}}),input,receipt);
   return row?{state:'NOTICE_REQUESTED' as const,orderId:row.orderId,notificationId:row.notificationId,receipt}:{state:'RECONCILE_ONLY' as const};
  }catch{return {state:'RECONCILE_ONLY' as const};}
 }
 async submitDebit(input:Input,orderId:string,notificationId:string){
  const initial=planTrialFirstDebit({...input,now:this.clock()});
  if(initial.state==='RECONCILE_ONLY')return {state:'RECONCILE_ONLY' as const};
  if(initial.state!=='NEEDS_NOTICE'||input.amountPaise<100||!id(orderId,'order')||!id(notificationId,'notification')||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)||!/^\+?[0-9]{10,15}$/.test(input.contact))return {state:'BLOCKED' as const};
  try{
   const row=this.validOrder(await this.transport({method:'GET',path:'/orders/'+orderId}),input,receiptFor(initial.cycleKey),orderId);
   if(!row||row.notificationId!==notificationId||row.notificationStatus!=='delivered'||!ts(row.deliveredAt)||!await this.confirmed(input,input.debitAt))return {state:'BLOCKED' as const};
   const plan=planTrialFirstDebit({...input,now:this.clock(),notice:{source:'VERIFIED_ISSUER',cycleKey:initial.cycleKey,mandateId:input.mandate!.id,amountPaise:input.amountPaise,currency:'INR',sentAt:row.deliveredAt,debitAt:input.debitAt}});
   if(!plan.mayRequestDebit)return {state:'BLOCKED' as const};
   if(!await this.claim({stage:'DEBIT',cycleKey:initial.cycleKey,orderId})||this.clock()!==input.debitAt)return {state:'RECONCILE_ONLY' as const};
  }catch{return {state:'RECONCILE_ONLY' as const};}
  try{
   const result=object(await this.transport({method:'POST',path:'/payments/create/recurring',body:{email:input.email,contact:input.contact,amount:input.amountPaise,currency:'INR',order_id:orderId,customer_id:input.customerId,token:input.mandate!.id,recurring:true,method:'upi'}}));
   if(result.razorpay_order_id!==orderId||!id(result.razorpay_payment_id,'pay'))return {state:'RECONCILE_ONLY' as const};
   return {state:'SUBMITTED' as const,paymentId:result.razorpay_payment_id as string};
  }catch{return {state:'RECONCILE_ONLY' as const};}
 }
}
