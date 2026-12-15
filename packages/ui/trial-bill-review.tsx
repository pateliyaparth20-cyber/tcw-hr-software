'use client';
import {useEffect,useRef} from 'react';
import {ArrowRight,ReceiptText} from 'lucide-react';
import type {TrialProgress} from './trial-autopay-setup';

export type TrialBill={reference:string;currency:'INR';amount:0;issuedAt:string;authorizedAt:string;authorizationAmount:200;firstChargeAt:string;simulation:boolean};
const billingDate=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'});
export function readTrialBill(value:unknown):TrialBill|null{
 if(!value||typeof value!=='object')return null;
 const b=value as Partial<TrialBill>;
 if(typeof b.simulation!=='boolean'||b.amount!==0||b.authorizationAmount!==200||b.currency!=='INR'||typeof b.reference!=='string'||b.reference.length<5||b.reference.length>120||
   typeof b.issuedAt!=='string'||typeof b.authorizedAt!=='string'||typeof b.firstChargeAt!=='string')return null;
 const issued=Date.parse(b.issuedAt),authorized=Date.parse(b.authorizedAt),first=Date.parse(b.firstChargeAt);
 if(!Number.isFinite(issued)||!Number.isFinite(authorized)||!Number.isFinite(first)||issued<authorized||first<authorized+72*3600000)return null;
 return b as TrialBill;
}

export function TrialBillReview({bill,progress,busy,error,onRetry,onContinue,onSignOut}:{bill:TrialBill|null;progress:TrialProgress;busy:boolean;error:string;onRetry:()=>void;onContinue:()=>void;onSignOut:()=>void}){
 const title=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{title.current?.focus({preventScroll:true})},[]);
 const selected=progress.selectedPlan??'';
 const plan=selected.slice(0,1).toUpperCase()+selected.slice(1).toLowerCase();
 return <main className="trial-onboarding-stage">
  <section className="trial-welcome trial-autopay" aria-labelledby="trial-bill-title">
   <span className="trial-welcome-icon"><ReceiptText size={32} aria-hidden="true"/></span>
   <h1 id="trial-bill-title" ref={title} tabIndex={-1}>Trial Bill</h1>
   {bill?<><p className="trial-welcome-muted">{bill.simulation?'Test Preview · Not A Tax Invoice':'Trial Confirmation · Not A Tax Invoice'}</p>
    <dl className="trial-autopay-breakdown">
     <div><dt>Reference</dt><dd>{bill.reference}</dd></div>
     {progress.selectedPlan&&<div><dt>Plan</dt><dd>{plan} · {progress.cycle==='YEARLY'?'Yearly':'Monthly'}</dd></div>}
     <div><dt>3-Day Trial Total</dt><dd>₹0.00</dd></div>
     <div><dt>AutoPay Setup Authorization (Separate)</dt><dd>₹2.00</dd></div>
     <div><dt>Earliest First Plan Fee</dt><dd>{billingDate.format(new Date(bill.firstChargeAt))} IST</dd></div>
    </dl>
    <p className="trial-welcome-muted">The ₹2.00 Setup Authorization Is Separate From Your ₹0.00 Trial Bill. {bill.simulation?'No Money Was Charged In This Test.':''}</p>
   </>:!error&&<p role="status">Loading Your Trial Bill…</p>}
   {error&&<p className="trial-onboarding-error" role="alert">{error}</p>}
   <div className="trial-autopay-actions">
    {bill&&<button className="btn primary" type="button" disabled={busy} onClick={onContinue}>Continue To Dashboard <ArrowRight size={17} aria-hidden="true"/></button>}
    {!bill&&error&&<button className="btn secondary" type="button" disabled={busy} onClick={onRetry}>Retry Bill</button>}
    <button className="co-text" type="button" disabled={busy} onClick={onSignOut}>Sign Out</button>
   </div>
  </section>
 </main>;
}

