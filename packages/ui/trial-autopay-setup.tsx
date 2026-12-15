'use client';
import {useEffect,useRef,useState} from 'react';
import {ArrowRight,LockKeyhole,ShieldCheck} from 'lucide-react';
import {api,type Session} from './core';
import {checkedSubscriptionPayment,paymentSdk} from './payment-provider';

export type TrialProgress={state:'CHOOSE_PLAN'|'SETUP_AUTOPAY'|'TRIAL_BILL'|'WELCOME'|'COMPLETE';selectedPlan?:string;cycle?:'MONTHLY'|'YEARLY';trialBillAcknowledged?:boolean;checkoutChannel?:'RAZORPAY_REGISTRATION_LINK'};
type Quote={available?:boolean;authorizationAmount?:number;recurringAmount?:number;currency?:string;reason?:string};
type Proof={paymentId:string;subscriptionId:string;signature:string};
const inr=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
const validAmount=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
const endpoint='subscription/trial-autopay';
const availabilityCopy:Record<string,string>={
 UPI_AMOUNT_NOT_AVAILABLE:'This Plan Amount Is Not Available For UPI AutoPay.',
 RECONCILIATION_REQUIRED:'An Earlier Setup Needs To Be Checked. Do Not Start Another Payment.',
 PROVIDER_NOT_CONNECTED:'Razorpay Is Not Connected For Trial AutoPay.',
 TEST_MODE_NOT_VERIFIED:'Razorpay Is Not Ready To Confirm Trial AutoPay.',
};
function validCheckout(c:any,expectedRecurringAmount:number,now:number){
 const expires=Date.parse(c?.expiresAt??''),first=Date.parse(c?.firstChargeAt??'');
 // This browser path is staging-only. Never open the SDK for a simulated or a live-key response.
 return c?.simulation===false&&c.authorizationAmount===200&&c.currency==='INR'&&c.recurringAmount===expectedRecurringAmount&&
  /^rzp_test_[A-Za-z0-9]{6,60}$/.test(c.keyId??'')&&/^sub_[A-Za-z0-9]{6,60}$/.test(c.subscriptionId??'')&&
  Number.isFinite(expires)&&Number.isFinite(first)&&expires>now&&first>=expires+3*86400000;
}

type TrialSetupProps={session:Session;progress:TrialProgress;onVerified:(next:TrialProgress)=>void;onSignOut:()=>void;signingOut:boolean};
export function TrialAutoPaySetup(props:TrialSetupProps){
 return props.progress.checkoutChannel==='RAZORPAY_REGISTRATION_LINK'?<TrialHostedAutoPaySetup {...props}/>:<TrialLegacyAutoPaySetup {...props}/>;
}

function TrialLegacyAutoPaySetup({session,progress,onVerified,onSignOut,signingOut}:TrialSetupProps){
 const [quote,setQuote]=useState<Quote|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[consent,setConsent]=useState(false),[attempt,setAttempt]=useState(0),[pending,setPending]=useState<Proof|null>(null),[recheckOnly,setRecheckOnly]=useState(false);
 const lock=useRef(false),live=useRef(false),requestKey=useRef(''),heading=useRef<HTMLHeadingElement>(null),verified=useRef(onVerified);
 verified.current=onVerified;
 useEffect(()=>{live.current=true;heading.current?.focus({preventScroll:true});return()=>{live.current=false}},[]);
 useEffect(()=>{
  let current=true;setLoading(true);setError('');setQuote(null);setConsent(false);
  api(endpoint).then(data=>{
   if(!current)return;
   const next=data?.trialOnboarding;
   if(next?.state==='TRIAL_BILL'||next?.state==='WELCOME'&&next?.trialBillAcknowledged===true||next?.state==='COMPLETE'){verified.current(next);return;}
   setQuote(data??{});
  }).catch(()=>{if(current)setError('Could Not Load AutoPay Details. Please Try Again.')}).finally(()=>{if(current)setLoading(false)});
  return()=>{current=false};
 },[attempt]);

 const recurring=quote?.recurringAmount;
 const offered=quote?.available===true&&quote.currency==='INR'&&quote.authorizationAmount===200&&validAmount(recurring)&&(progress.cycle==='MONTHLY'||progress.cycle==='YEARLY')&&['STARTER','GROWTH','ENTERPRISE'].includes(progress.selectedPlan??'');
 const cadence=progress.cycle==='YEARLY'?'Year':'Month';
 const plan=progress.selectedPlan?progress.selectedPlan.slice(0,1)+progress.selectedPlan.slice(1).toLowerCase():'';
 const finish=()=>{lock.current=false;if(live.current)setBusy(false)};
 async function verify(proof:Proof){
  if(live.current)setPending(proof);
  try{
   const result=await api(endpoint,'POST',{action:'VERIFY',...proof},session.csrf);
   const next=result?.trialOnboarding;
   if(next?.state!=='TRIAL_BILL'&&!(next?.state==='WELCOME'&&next?.trialBillAcknowledged===true)&&next?.state!=='COMPLETE')throw new Error();
   if(live.current){setPending(null);verified.current(next)}
  }catch{if(live.current)setError('AutoPay Is Not Confirmed Yet. Check Status Before Trying Another Payment.')}
  finally{finish()}
 }
 async function begin(){
  if(lock.current||signingOut||!offered||!consent||pending||recheckOnly||!validAmount(recurring))return;
  lock.current=true;setBusy(true);setError('');
  try{
   requestKey.current ||= crypto.randomUUID();
   const result=await api(endpoint,'POST',{action:'CREATE',requestKey:requestKey.current,consent:true,expectedRecurringAmount:recurring},session.csrf);
   const c=result?.checkout;
   if(!live.current){finish();return;}
   if(!validCheckout(c,recurring,Date.now())){
    setConsent(false);
    setError('Checkout Details Could Not Be Confirmed. Razorpay Was Not Opened.');
    finish();return;
   }
   const Constructor=await paymentSdk('STANDARD');
   if(!live.current){finish();return;}
   let callbackStarted=false;
   const instance=new Constructor({
    key:c.keyId,name:'TCW HR Software',description:plan+' Trial AutoPay Setup',subscription_id:c.subscriptionId,redirect:false,
    config:{display:{blocks:{upi:{name:'UPI AutoPay',instruments:[{method:'upi'}]}},sequence:['block.upi'],preferences:{show_default_blocks:false}}},
    theme:{color:'#6534bb'},
    handler:(response:unknown)=>{
     if(callbackStarted||!live.current)return;
     callbackStarted=true;
     try{
      const checked=checkedSubscriptionPayment(response,c.subscriptionId);
      void verify({paymentId:checked.razorpay_payment_id,subscriptionId:checked.razorpay_subscription_id,signature:checked.razorpay_signature});
     }catch{setRecheckOnly(true);setConsent(false);setError('The AutoPay Response Did Not Match. Check Status Before Starting Another Setup.');finish()}
    },
    modal:{ondismiss:()=>{if(!callbackStarted){setConsent(false);setError('Razorpay Was Closed Before Confirmation. Your Trial Is Not Active.');finish()}}}
   });
   instance.open();
  }catch{
   setError('Could Not Open AutoPay Checkout. Check The Details And Try Again.');
   // A stale quote needs fresh consent. Keep the existing request key on ambiguous failures.
   setConsent(false);finish();
  }
 }
 return <main className="trial-onboarding-stage">
  <section className="trial-welcome trial-autopay" aria-labelledby="trial-autopay-title">
   <span className="trial-welcome-icon"><ShieldCheck size={32} aria-hidden="true"/></span>
   <h1 id="trial-autopay-title" ref={heading} tabIndex={-1}>Subscription Checkout</h1>
   {plan&&<p className="trial-welcome-muted">{plan} Plan · Billed {cadence==='Year'?'Yearly':'Monthly'} After Trial</p>}
   <p className="trial-gateway-label"><LockKeyhole size={14} aria-hidden="true"/> UPI AutoPay With Razorpay</p>
   {loading?<p role="status">Checking Razorpay…</p>:offered&&validAmount(recurring)?<>
    <dl className="trial-autopay-breakdown">
     <div><dt>Trial Plan Fee Today</dt><dd>₹0.00</dd></div>
     <div><dt>AutoPay Setup Authorization Today</dt><dd>₹2.00</dd></div>
     <div><dt>Plan Fee After Trial</dt><dd>{inr.format(recurring/100)} / {cadence}</dd></div>
    </dl>
    <p className="trial-welcome-muted">Verify UPI AutoPay In Razorpay To Get Your ₹0 Trial Bill. The First Plan Fee Is Not Due For At Least 3 Days.</p>
    {!pending&&!recheckOnly&&<label className="trial-autopay-consent"><input type="checkbox" checked={consent} disabled={busy||signingOut} onChange={e=>setConsent(e.target.checked)}/><span>I Agree To The ₹2.00 Setup And {inr.format(recurring/100)} Per {cadence} After The Trial.</span></label>}
   </>:<p role="status">{availabilityCopy[quote?.reason??'']??'AutoPay Is Not Available.'} Your Trial Is Not Active.</p>}
   {error&&<p className="trial-onboarding-error" role="alert">{error}</p>}
   <div className="trial-autopay-actions">
    {pending?<button type="button" className="btn primary" disabled={busy||signingOut} onClick={()=>{if(lock.current)return;lock.current=true;setBusy(true);setError('');void verify(pending)}}>{busy?'Checking AutoPay…':'Check AutoPay Status'}</button>
     :offered&&!recheckOnly?<button type="button" className="btn primary" disabled={!consent||busy||signingOut} onClick={()=>void begin()}>{busy?'Setting Up AutoPay…':'Continue To Razorpay'}<ArrowRight size={17} aria-hidden="true"/></button>:null}
    {!loading&&!busy&&!pending&&(!offered||error||recheckOnly)&&<button type="button" className="btn secondary" disabled={signingOut} onClick={()=>setAttempt(n=>n+1)}>{recheckOnly?'Check AutoPay Status':'Refresh Details'}</button>}
    <button type="button" className="co-text" disabled={busy||signingOut} onClick={onSignOut}>Sign Out</button>
   </div>
  </section>
 </main>;
}

function hostedCheckoutLink(value:unknown,expiresAt:unknown,now=Date.now()){
 if(typeof value!=='string'||!/^https:\/\/rzp\.io\/(?:i|rzp)\/[A-Za-z0-9_-]{1,128}$/.test(value))return null;
 const expires=typeof expiresAt==='string'?Date.parse(expiresAt):NaN;
 return Number.isFinite(expires)&&expires>now?value:null;
}

function TrialHostedAutoPaySetup({session,progress,onVerified,onSignOut,signingOut}:TrialSetupProps){
 type HostedQuote={available?:boolean;authorizationAmount?:number;recurringAmount?:number;currency?:string;channel?:string;simulation?:boolean;reason?:string;checkout?:{checkoutUrl?:string;expiresAt?:string}};
 const endpoint='subscription/trial-razorpay',storageKey='tcw:trial-hosted-request:'+session.company?.id+':'+progress.selectedPlan+':'+progress.cycle;
 const [quote,setQuote]=useState<HostedQuote|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[consent,setConsent]=useState(false),[attempt,setAttempt]=useState(0),[created,setCreated]=useState(false),[now,setNow]=useState(Date.now);
 const lock=useRef(false),live=useRef(false),requestKey=useRef(''),verified=useRef(onVerified),heading=useRef<HTMLHeadingElement>(null);
 verified.current=onVerified;
 useEffect(()=>{live.current=true;heading.current?.focus({preventScroll:true});return()=>{live.current=false}},[]);
 useEffect(()=>{
  let active=true;setLoading(true);setError('');setConsent(false);
  api(endpoint).then(data=>{
   if(!active)return;
   const next=data?.trialOnboarding;
   if(next?.state==='TRIAL_BILL'||next?.state==='WELCOME'&&next?.trialBillAcknowledged===true||next?.state==='COMPLETE'){verified.current(next);return;}
   setQuote(data??{});
  }).catch(()=>{if(active){setQuote(null);setError('Could Not Load Razorpay AutoPay Details. Try Again.')}}).finally(()=>{if(active)setLoading(false)});
  return()=>{active=false};
 },[attempt]);
 const recurring=quote?.recurringAmount,expiry=quote?.checkout?.expiresAt;
 useEffect(()=>{
  if(!expiry)return;
  const end=Date.parse(expiry);
  setNow(Date.now());
  if(!Number.isFinite(end)||end<=Date.now())return;
  const id=window.setTimeout(()=>setNow(Date.now()),Math.min(end-Date.now()+10,2147483647));
  return()=>window.clearTimeout(id);
 },[expiry]);
 const offered=quote?.channel==='RAZORPAY_REGISTRATION_LINK'&&quote.available===true&&typeof quote.simulation==='boolean'&&quote.currency==='INR'&&quote.authorizationAmount===200&&validAmount(recurring)&&(progress.cycle==='MONTHLY'||progress.cycle==='YEARLY')&&['STARTER','GROWTH','ENTERPRISE'].includes(progress.selectedPlan??'');
 const link=offered&&quote?.simulation===false?hostedCheckoutLink(quote?.checkout?.checkoutUrl,expiry,now):null;
 const existing=created||!!quote?.checkout;
 const cadence=progress.cycle==='YEARLY'?'Year':'Month',plan=progress.selectedPlan?progress.selectedPlan[0]+progress.selectedPlan.slice(1).toLowerCase():'';
 async function run(action:'CREATE'|'VERIFY'){
  if(lock.current||signingOut||loading||(action==='CREATE'&&(!offered||!consent||existing||!validAmount(recurring))))return;
  lock.current=true;setBusy(true);setError('');setNotice('');
  try{
   let payload:Record<string,unknown>={action};
   if(action==='CREATE'){
    if(!requestKey.current){
     try{requestKey.current=sessionStorage.getItem(storageKey)||''}catch{}
     if(!requestKey.current){
      requestKey.current=crypto.randomUUID();
      try{sessionStorage.setItem(storageKey,requestKey.current)}catch{}
     }
    }
    payload={action,requestKey:requestKey.current,consent:true,expectedRecurringAmount:recurring};
   }
   const result=await api(endpoint,'POST',payload,session.csrf);
   if(!live.current)return;
   if(action==='VERIFY'){
    const next=result?.trialOnboarding;
    if(result?.status==='VERIFIED'&&next?.state==='TRIAL_BILL'){verified.current(next);return;}
    setNotice('AutoPay Is Not Confirmed Yet. Check Again Before Starting Another Setup.');
    return;
   }
   setCreated(true);setConsent(false);setNow(Date.now());
   const checkout=result?.checkout;
   if(!checkout||typeof checkout!=='object'||result?.simulation!==undefined&&result.simulation!==quote?.simulation){
    setError('Razorpay Details Could Not Be Confirmed. Check AutoPay Status Before Retrying.');
    return;
   }
   setQuote(previous=>previous?{...previous,checkout}:previous);
   if(quote?.simulation!==true&&!hostedCheckoutLink(checkout.checkoutUrl,checkout.expiresAt))setError('The Razorpay Link Is Invalid Or Expired. Check AutoPay Status.');
  }catch{
   if(live.current){
    setConsent(false);
    setError(action==='CREATE'?'Could Not Confirm Setup. Check Status First. If Needed, Retry The Same Setup.':'AutoPay Is Not Confirmed Yet. Check Again Before Starting Another Setup.');
   }
  }finally{lock.current=false;if(live.current)setBusy(false);}
 }
 return <main className="trial-onboarding-stage"><section className="trial-welcome trial-autopay" aria-labelledby="trial-hosted-title">
  <span className="trial-welcome-icon"><ShieldCheck size={32} aria-hidden="true"/></span>
  <h1 id="trial-hosted-title" ref={heading} tabIndex={-1}>Subscription Checkout</h1>
  {plan&&<p className="trial-welcome-muted">{plan} Plan · Billed {cadence==='Year'?'Yearly':'Monthly'} After Trial</p>}
  <p className="trial-gateway-label"><LockKeyhole size={14} aria-hidden="true"/> UPI AutoPay With Razorpay</p>
  {loading?<p role="status">Checking Razorpay…</p>:offered&&validAmount(recurring)?<>
   <dl className="trial-autopay-breakdown"><div><dt>Trial Plan Fee Today</dt><dd>₹0.00</dd></div><div><dt>AutoPay Setup Authorization Today</dt><dd>₹2.00</dd></div><div><dt>Plan Fee After Trial</dt><dd>{inr.format(recurring/100)} / {cadence}</dd></div></dl>
   <p className="trial-welcome-muted">{quote?.simulation===true?'Preview Only. Razorpay Does Not Open And No Money Is Taken.':'After Approving AutoPay In Razorpay, Return Here And Check Status To Get Your ₹0 Trial Bill. The First Plan Fee Is Not Due For At Least 3 Days.'}</p>
   {!existing&&<label className="trial-autopay-consent"><input type="checkbox" checked={consent} disabled={busy||signingOut} onChange={event=>setConsent(event.target.checked)}/><span>I Agree To The ₹2.00 Setup And {inr.format(recurring/100)} Per {cadence} After The Trial.</span></label>}
  </>:<p role="status">{availabilityCopy[quote?.reason??'']??'Razorpay AutoPay Is Not Available.'} Your Trial Is Not Active.</p>}
  {notice&&<p role="status">{notice}</p>}{error&&<p className="trial-onboarding-error" role="alert">{error}</p>}
  <div className="trial-autopay-actions">
   {!loading&&offered&&!existing&&<button type="button" className="btn primary" disabled={!consent||busy||signingOut} onClick={()=>void run('CREATE')}>{busy?'Working…':quote?.simulation===true?'Prepare Preview Setup':'Prepare Razorpay Setup'}</button>}
   {!loading&&link&&!busy&&!signingOut&&<a className="btn primary" href={link} target="_blank" rel="noopener noreferrer" onClick={event=>{if(!hostedCheckoutLink(link,expiry))event.preventDefault();}}>Open Razorpay <ArrowRight size={17} aria-hidden="true"/></a>}
   {!loading&&(offered||existing)&&<button type="button" className="btn secondary" disabled={busy||signingOut} onClick={()=>void run('VERIFY')}>Check AutoPay Status</button>}
   {!loading&&!offered&&!existing&&<button type="button" className="btn secondary" disabled={busy||signingOut} onClick={()=>setAttempt(value=>value+1)}>Refresh Details</button>}
   <button type="button" className="co-text" disabled={busy||signingOut} onClick={onSignOut}>Sign Out</button>
  </div>
 </section></main>;
}
