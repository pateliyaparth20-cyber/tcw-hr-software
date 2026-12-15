import {trialRazorpayRegistration,type PendingTrialRegistration,type TrialRegistrationTransport} from './trial-razorpay-registration';

type Candidate={registration:PendingTrialRegistration;reservationId:string};
type Verified=Extract<Awaited<ReturnType<ReturnType<typeof trialRazorpayRegistration>['verify']>>,{status:'VERIFIED'}>;
export type TrialRegistrationWebhookStore={
 // Look up a reservation by its unique, locally saved pair. Never trust a tenant ID from provider JSON.
 findByInvoice(gatewayRevision:string,invoiceId:string):Promise<Candidate|null>;
 // Durable compare-and-set: re-match reservation, invoice, order, tenant and terms; same proof replay is a no-op.
 recordVerified(candidate:Candidate,evidence:Verified):Promise<'recorded'|'already-recorded'|'conflict'>;
};
export type TrialWebhookHandler=(event:unknown,revision:string,mode:'LIVE'|'TEST')=>Promise<'unmatched'|'pending'|'handled'>;
const object=(v:unknown):Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const valid=(v:unknown,prefix:string):v is string=>typeof v==='string'&&new RegExp('^'+prefix+'_[a-zA-Z0-9]{6,64}$').test(v);

/** Only call from the authenticated Razorpay webhook, after its raw-body signature check. */
export function trialRegistrationWebhook(
 store:TrialRegistrationWebhookStore,bind:(revision:string)=>Promise<TrialRegistrationTransport>,clock?:()=>number,
):TrialWebhookHandler {
 return async (value,revision,mode)=>{
  const event=object(value),payload=object(event.payload),payment=object(object(payload.payment).entity),invoice=object(object(payload.invoice).entity);
  if(mode!=='LIVE'||(event.event!=='invoice.paid'&&event.event!=='payment.captured'))return 'unmatched';
  const invoiceId=event.event==='invoice.paid'?invoice.id:payment.invoice_id;
  if(!valid(invoiceId,'inv')||(payment.invoice_id!==undefined&&payment.invoice_id!==invoiceId))return 'unmatched';
  const candidate=await store.findByInvoice(revision,invoiceId);
  if(!candidate)return 'unmatched';
  const registration=candidate.registration;
  if(registration.invoiceId!==invoiceId||registration.revision!==revision||registration.mode!=='LIVE')return 'pending';
  if((payment.order_id!==undefined&&payment.order_id!==registration.orderId)||(invoice.order_id!==undefined&&invoice.order_id!==registration.orderId))return 'pending';
  const verified=await trialRazorpayRegistration(await bind(revision),clock).verify(registration,{mode,revision});
  if(verified.status==='PENDING')return 'pending';
  if((payment.id!==undefined&&payment.id!==verified.paymentId)||(invoice.payment_id!==undefined&&invoice.payment_id!==verified.paymentId))return 'pending';
  const result=await store.recordVerified(candidate,verified);
  return result==='conflict'?'pending':'handled';
 };
}
