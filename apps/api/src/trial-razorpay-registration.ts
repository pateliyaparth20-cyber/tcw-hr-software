import {createHash} from 'node:crypto';

const setupPaise=200 as const, day=86400;
type Cycle='MONTHLY'|'YEARLY';
type Json=Record<string,unknown>;
type Merchant={mode:'TEST'|'LIVE';revision:string};
/** Existing gateway must bind this server-only transport to one merchant revision. No default or real transport is wired. */
export type TrialRegistrationTransport=(revision:string,path:string,body?:Json)=>Promise<unknown>;
export type TrialRegistrationInput=Merchant&{
 tenantId:string;requestKey:string;cycle:Cycle;recurringPaise:number;consent:true;authorizationPaise:200;
 customer:{name:string;email:string;phone:string};
};
export type PendingTrialRegistration=Merchant&{
 reference:string;invoiceId:string;orderId:string;customerId:string;checkoutUrl:string;expiresAt:number;
 requestedAt:number;mandateExpiresAt:number;recurringPaise:number;cycle:Cycle;
};
type Verification= {status:'PENDING'}|{status:'VERIFIED';authorizationPaise:200;currency:'INR';paymentId:string;tokenId:string;customerId:string;authorizedAt:number;notBefore:number};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validId=(v:unknown,prefix:string):v is string=>typeof v==='string'&&new RegExp('^'+prefix+'_[A-Za-z0-9]{6,64}$').test(v);
const int=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v);
function obj(v:unknown):Json{return !!v&&typeof v==='object'&&!Array.isArray(v)?v as Json:{};}
function link(raw:unknown){
 if(typeof raw!=='string')throw new Error('Invalid Razorpay registration link');
 let u:URL;try{u=new URL(raw)}catch{throw new Error('Invalid Razorpay registration link')}
 if(u.origin!=='https://rzp.io'||u.username||u.password||u.search||u.hash||!/^\/(i|rzp)\/[a-zA-Z0-9_-]{5,80}$/.test(u.pathname))
  throw new Error('Unapproved Razorpay registration link');
 return u.href;
}
function identity(x:Merchant){
 return (x.mode==='TEST'||x.mode==='LIVE')&&typeof x.revision==='string'&&x.revision.length>=8&&x.revision.length<=100;
}
/**
 * Adapter candidate for the separate UPI Recurring registration-link flow.
 * Call create only after the caller persists a single CREATING reservation.
 * A timeout is indeterminate: reconcile that reference; never create again automatically.
 * Verification uses server-side provider entities, never browser return parameters.
 */
export function trialRazorpayRegistration(request:TrialRegistrationTransport,now=()=>Math.floor(Date.now()/1000)){
 return {
  async create(input:TrialRegistrationInput):Promise<PendingTrialRegistration>{
   const {customer,cycle}= {customer:input.customer,cycle:input.cycle};
   if(!identity(input)||!uuid.test(input.tenantId)||!uuid.test(input.requestKey)||input.consent!==true||input.authorizationPaise!==setupPaise||
       !int(input.recurringPaise)||input.recurringPaise<500||input.recurringPaise>1_500_000||(cycle!=='MONTHLY'&&cycle!=='YEARLY')||
       !customer?.name?.trim()||customer.name.length>100||!/^\S+@\S+\.\S+$/.test(customer.email)||customer.email.length>254||!/^\+91[6-9][0-9]{9}$/.test(customer.phone))
    throw new Error('Invalid trial authorization');
   const requestedAt=now(),expiresAt=requestedAt+15*60,mandateExpiresAt=requestedAt+365*day;
   const reference='TCWTRIAL-'+createHash('sha256').update(input.tenantId+'|'+input.requestKey).digest('hex').slice(0,28);
   const invoice=obj(await request(input.revision,'subscription_registration/auth_links',{
    customer:{name:customer.name.trim(),email:customer.email,contact:customer.phone},type:'link',amount:setupPaise,currency:'INR',
    description:'TCW HR Trial AutoPay authorization',subscription_registration:{method:'upi',max_amount:input.recurringPaise,expire_at:mandateExpiresAt,frequency:cycle==='MONTHLY'?'monthly':'yearly'},
    receipt:reference,expire_by:expiresAt,email_notify:false,sms_notify:false,
   }));
   if(!validId(invoice.id,'inv')||!validId(invoice.order_id,'order')||!validId(invoice.customer_id,'cust')||
       invoice.status!=='issued'||invoice.amount!==setupPaise||invoice.currency!=='INR'||invoice.partial_payment!==false||
       invoice.expire_by!==expiresAt||invoice.receipt!==reference&&invoice.invoice_number!==reference)
    throw new Error('Razorpay did not confirm exactly ₹2. Reconcile the reference before retrying.');
   return {revision:input.revision,mode:input.mode,reference,invoiceId:invoice.id,orderId:invoice.order_id,customerId:invoice.customer_id,
    checkoutUrl:link(invoice.short_url),expiresAt,requestedAt,mandateExpiresAt,recurringPaise:input.recurringPaise,cycle:cycle};
  },
  async resume(pending:PendingTrialRegistration){
   if(!identity(pending)||!validId(pending.invoiceId,'inv')||now()>=pending.expiresAt)return null;
   const invoice=obj(await request(pending.revision,'invoices/'+pending.invoiceId));
   if(invoice.id!==pending.invoiceId||invoice.order_id!==pending.orderId||invoice.customer_id!==pending.customerId||
      invoice.amount!==setupPaise||invoice.currency!=='INR'||invoice.expire_by!==pending.expiresAt||
      invoice.receipt!==pending.reference&&invoice.invoice_number!==pending.reference)
    throw new Error('Razorpay authorization invoice did not match');
   return invoice.status==='issued'&&invoice.partial_payment===false?link(invoice.short_url):null;
  },
  async verify(pending:PendingTrialRegistration,merchant:Merchant):Promise<Verification>{
   if(!identity(merchant)||!identity(pending)||merchant.revision!==pending.revision||merchant.mode!==pending.mode||
      !validId(pending.invoiceId,'inv')||!validId(pending.orderId,'order')||!validId(pending.customerId,'cust'))
    throw new Error('Trial authorization does not belong to this gateway');
   const invoice=obj(await request(merchant.revision,'invoices/'+pending.invoiceId));
   if(invoice.id!==pending.invoiceId||invoice.order_id!==pending.orderId||invoice.customer_id!==pending.customerId||
       invoice.amount!==setupPaise||invoice.currency!=='INR'||invoice.receipt!==pending.reference&&invoice.invoice_number!==pending.reference)
    throw new Error('Razorpay authorization invoice did not match');
   if(invoice.status==='issued')return {status:'PENDING'};
   const paidAt=invoice.paid_at;
   if(invoice.status!=='paid'||invoice.amount_paid!==setupPaise||invoice.amount_due!==0||!validId(invoice.payment_id,'pay')||
      !int(paidAt)||paidAt<pending.requestedAt||paidAt>pending.expiresAt||paidAt>now())
    throw new Error('Razorpay did not confirm a valid ₹2 authorization');
   const payment=obj(await request(merchant.revision,'payments/'+invoice.payment_id));
   if(payment.id!==invoice.payment_id||payment.order_id!==pending.orderId||payment.invoice_id!==pending.invoiceId||
      payment.customer_id!==pending.customerId||payment.method!=='upi'||payment.currency!=='INR'||payment.amount!==setupPaise||
      payment.captured!==true||payment.status!=='captured'||payment.amount_refunded!==0)
    throw new Error('Razorpay captured payment did not match this authorization');
   // Never infer a token by choosing another payment or the latest token for this customer.
   if(!validId(payment.token_id,'token'))return {status:'PENDING'};
   const token=obj(await request(merchant.revision,'customers/'+pending.customerId+'/tokens/'+payment.token_id));
   const details=obj(token.recurring_details),notBefore=paidAt+3*day;
   if(token.id!==payment.token_id||token.method!=='upi'||token.recurring!==true||details.status!=='confirmed'||
      !int(token.expired_at)||token.expired_at<=Math.max(notBefore,now())||token.expired_at>pending.mandateExpiresAt||
      token.max_amount!==pending.recurringPaise)
    throw new Error('Razorpay did not confirm the linked recurring mandate');
   return {status:'VERIFIED',currency:'INR',authorizationPaise:setupPaise,paymentId:invoice.payment_id,tokenId:payment.token_id,customerId:pending.customerId,authorizedAt:paidAt,notBefore};
  }
 };
}
