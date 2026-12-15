'use client';
import {PasswordField} from './password-field';
import React,{useEffect,useRef,useState} from 'react';
import {usePathname,useRouter,useSearchParams} from 'next/navigation';
import {SubscriptionPayment} from './subscription-payment';
import {TrialAutoPaySetup,type TrialProgress} from './trial-autopay-setup';
import {TrialBillReview,readTrialBill,type TrialBill} from './trial-bill-review';
import {ArrowLeft,ArrowRight,ArrowUpRight,Check,CheckCircle2,Clock3,CreditCard,Download,Layers,Loader2,LockKeyhole,Monitor,MessageCircle,RefreshCw,ShieldCheck,Sparkles,Users,Wallet,X,KeyRound,Webhook,Copy,FlaskConical,Radio,ChevronRight,Pencil} from 'lucide-react';
import {api,useApp,useData,Loading,Failure,Badge,Confirm,Modal,currencyValue,displayDate,saveLocalSessionSnapshot,clearLocalSessionState,type Session} from './core';
import {billingLimited} from '../billing-access';
import {isPlanDowngrade} from '../subscription-policy';
import type {Row} from './config';
import {useProductLogo} from './product-logo';
import './subscription-plans.css';
import './trial-onboarding.css';
import './payment-settings.css';
const title=(s:string)=>s.slice(0,1)+s.slice(1).toLowerCase();
export function SubscriptionPlans({manage=false}:{manage?:boolean}){
 const router=useRouter(),pathname=usePathname(),params=useSearchParams();
 const q=useData('subscription'),{session,can,mutate,notify,currency}=useApp();
 const[cycle,setCycle]=useState<'MONTHLY'|'YEARLY'>('MONTHLY'),[error,setError]=useState(''),[salesOpen,setSalesOpen]=useState(false),[stopAutoPay,setStopAutoPay]=useState<string|null>(null);
 const canPay=can('company','EDIT');
 const[downloading,setDownloading]=useState<string|null>(null);
 if(q.isLoading)return <Loading/>;if(q.error)return <Failure error={q.error}/>;
 async function downloadInvoice(inv:Row){setDownloading(inv.id);try{const response=await fetch('/api/subscription/invoices/'+encodeURIComponent(inv.id)+'/download',{credentials:'same-origin',cache:'no-store'});if(!response.ok){const failure=await response.json().catch(()=>({}));throw new Error(failure.message??'Invoice could not be downloaded.');}if(!response.headers.get('content-type')?.includes('application/pdf'))throw new Error('Invoice response was unavailable. Please sign in again.');const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;link.download=inv.number+'.pdf';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}catch(e:any){setError(e.message)}finally{setDownloading(null)}}
 const data=q.data??{},company=data.company??{},plans:Row[]=data.plans??[],gateway=data.gateway??{},usage=data.usage??{},invoices:Row[]=data.invoices??[],current=plans.find(p=>p.name===company.plan),rate=Number(data.gstPercent??18),isYear=cycle==='YEARLY',canCheckout=gateway.configured||(!isYear&&data.upiConfigured),charges:Row[]=data.recentCharges??[],expired=billingLimited(company);
 const mandate=(data.autopay??[]).find((row:Row)=>row.mode==='LIVE'&&!['cancelled','completed','expired','failed','abandoned'].includes(String(row.status).toLowerCase()));
 const mandateStatus=String(mandate?.status??'').toLowerCase();
 const autopayActive=!!mandate&&!mandate.cancelScheduled&&['authenticated','active'].includes(mandateStatus);
 const renewalLabel=autopayActive?'AutoPay enabled':mandate?.cancelScheduled?'AutoPay ending':mandateStatus==='created'?'AutoPay approval pending':
  mandateStatus==='pending'?'AutoPay retry pending':mandate?'AutoPay needs attention':'Manual renewal';
 const renewalCycle=cycle==='YEARLY'&&current?.yearlyPrice?'YEARLY':cycle==='MONTHLY'&&current?.monthlyPrice?'MONTHLY':current?.yearlyPrice?'YEARLY':'MONTHLY';
 const renewReady=Boolean(current&&gateway.configured&&(renewalCycle==='YEARLY'?current.yearlyPrice:current.monthlyPrice));
 const money=(amount:number)=>currencyValue(amount,currency),price=(p:Row)=>isYear?p.yearlyPrice:p.monthlyPrice;
 const pick=(p:Row,period=cycle)=>{router.push('/subscription/checkout?plan='+encodeURIComponent(p.name)+'&cycle='+period);setError('');};
 const routePlan=pathname.endsWith('/checkout')?plans.find(p=>p.name===params.get('plan')):null;
 const routeCycle=params.get('cycle')==='YEARLY'?'YEARLY':'MONTHLY';
 const paymentId=pathname.match(/\/subscription\/payment\/([a-f0-9-]+)$/i)?.[1];
 if(paymentId)return <SubscriptionPayment checkoutId={paymentId}/>;
 return <div className={'tcw-pricing '+(!manage?'tcw-pricing-locked':'')}>
  <div className="pricing-path"><span>Workspace</span><span>/</span><strong>{routePlan?'Upgrade plan / Checkout':'Subscription Plans'}</strong>{!manage&&<button onClick={async()=>{await api('auth/logout','POST',undefined,session.csrf);window.location.href='/login';}}>Sign out</button>}</div>
  {routePlan?<SubscriptionCheckout key={String(company.updatedAt??'')+routePlan.name+routeCycle} onRefresh={()=>q.refetch()} data={data} blockedByMandate={Boolean(mandate)} selected={routePlan} cycle={routeCycle} onCycle={value=>router.replace('/subscription/checkout?plan='+routePlan.name+'&cycle='+value)} onClose={()=>router.push('/subscription')}/>:<>
   <header className="pc-hero"><div><h1>Subscription plan</h1></div><div className="pc-cycle" role="group" aria-label="Billing cycle"><button aria-pressed={!isYear} className={!isYear?'active':''} onClick={()=>setCycle('MONTHLY')}>Monthly</button><button aria-pressed={isYear} className={isYear?'active':''} onClick={()=>setCycle('YEARLY')}>Yearly</button></div></header>
   <section className={'pc-current'+(expired?' pc-current-expired':'')} aria-label="Current subscription">
    <div className="pc-current-details"><strong>{title(String(company.plan??'STARTER'))} plan</strong><Badge value={expired?'EXPIRED':company.status}/>
     <span>{renewalLabel}</span>{company.expiresAt&&<small>{expired?'Ended':'Ends'} {displayDate(company.expiresAt)}</small>}</div>
    <div className="pc-current-actions">
     {canPay&&expired&&!mandate&&<button type="button" className="btn primary" disabled={!renewReady} onClick={()=>current&&pick(current,renewalCycle)}>Renew plan <ArrowRight size={16}/></button>}
     {canPay&&mandateStatus==='created'&&mandate.providerRef&&<button type="button" className="btn secondary" onClick={()=>router.push('/subscription/payment/'+encodeURIComponent(mandate.id))}>Resume payment</button>}
     {canPay&&mandate?.providerRef&&<button type="button" className="btn secondary" onClick={()=>setStopAutoPay(mandate.id)}>Turn off AutoPay</button>}
     <a href="#billing-history">Billing history</a>
    </div>
    {data.renewalInvoice&&<p className="pc-current-message">
     Renewal invoice <strong>{data.renewalInvoice.number}</strong> · {money(data.renewalInvoice.total)} · {data.renewalInvoice.status==='OVERDUE'?'Overdue':'Awaiting payment'} <a href="#billing-history">View invoice</a>
    </p>}
    {expired&&mandate&&!autopayActive&&<p className="pc-current-message">Resolve or turn off the existing mandate before paying manually.</p>}
    {expired&&!mandate&&!renewReady&&<p className="pc-current-message">Online renewal is temporarily unavailable. Contact billing for help.</p>}
   </section>
   <PlanComparison plans={plans} currentPlan={company.plan} cycle={cycle} includeGst={data.pricesIncludeGst} rate={rate} currency={currency} canPay={canPay} canCheckout={canCheckout&&!mandate} expired={expired} onPick={pick} onContactSales={()=>setSalesOpen(true)}/>
   
   {!canCheckout&&<p className="pricing-inline-note">{isYear?'Yearly checkout becomes available after annual prices and the gateway are configured.':'Online payment setup is in progress. Contact your administrator for billing assistance.'}</p>}
   <section id="billing-history" className="pricing-surface pricing-history pc-history"><div className="pricing-section-title"><div><h2>Billing history</h2></div><span>{invoices.length} invoices</span></div><div className="pricing-history-scroll"><table><thead><tr><th>Invoice</th><th>Date</th><th>Amount</th><th>Status</th><th>Invoice PDF</th></tr></thead><tbody>{invoices.map(inv=><tr key={inv.id}><td>{inv.number}</td><td>{displayDate(inv.createdAt)}</td><td>{money(inv.total)}</td><td><Badge value={inv.status}/></td><td><button className="btn secondary small" disabled={!!downloading} onClick={()=>downloadInvoice(inv)}><Download size={14}/>{downloading===inv.id?'Preparing…':'Download'}</button></td></tr>)}{!invoices.length&&<tr><td colSpan={5}><div className="pc-invoice-empty"><Download size={29}/><strong>No invoices yet</strong><p>Renewal invoices appear here when your plan ends.</p></div></td></tr>}</tbody></table></div>{charges.some(c=>c.mode==='TEST')&&<small className="pricing-test-history">Sandbox payments are recorded separately and do not appear as paid production invoices.</small>}</section>
  </>}
  {!routePlan&&<p className="pc-footnote"><ShieldCheck size={14}/> {autopayActive?'Auto Pay is active for your approved mandate. Manage or cancel recurring payments through your payment app or bank.':'Manual renewal · No automatic debits.'} Login, profiles and attendance remain available after expiry.</p>}
  {error&&<div className="pricing-feedback error" role="alert"><X size={18}/><span>{error}</span></div>}
  {stopAutoPay&&<Confirm title="Turn off AutoPay?" description="This stops future automatic renewals once Razorpay confirms cancellation. Any paid time on your plan stays available."
    onClose={()=>setStopAutoPay(null)} onConfirm={async()=>{await api('subscription/autopay-cancel','POST',{checkoutId:stopAutoPay,immediate:true,confirm:true},session.csrf);await q.refetch();notify('AutoPay status updated.');}}/>}
  {salesOpen&&<ContactSales cycle={cycle} onClose={()=>setSalesOpen(false)}/>}

 </div>;
}



const trialKeys=['STARTER','GROWTH','ENTERPRISE'];
export function TrialPlanOnboarding({session,initial}:{session:Session;initial:TrialProgress}){
 const router=useRouter();
 const [progress,setProgress]=useState(initial),[catalog,setCatalog]=useState<Row|null>(null),[trialBill,setTrialBill]=useState<TrialBill|null>(null);
 const [cycle,setCycle]=useState<'MONTHLY'|'YEARLY'>('MONTHLY'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[catalogAttempt,setCatalogAttempt]=useState(0);
 const inFlight=useRef(false);
 useEffect(()=>{
  if(window.location.pathname!=='/subscription'||window.location.search)router.replace('/subscription');
 },[router]);
 useEffect(()=>{
  if(progress.state!=='CHOOSE_PLAN'&&progress.state!=='TRIAL_BILL')return;
  let active=true;setError('');
  api('subscription').then(data=>{
   if(!active)return;
   setCatalog(data);
   const fromServer=data.trialOnboarding??data.company?.profile?.trialOnboarding;
   if(fromServer?.state==='TRIAL_BILL'){
    const bill=readTrialBill(data.trialBill);
    if(!bill)throw new Error('The verified Trial Bill could not be loaded. Try again.');
    setTrialBill(bill);
    if(progress.state!=='TRIAL_BILL')setProgress(fromServer);
   }else if(fromServer?.state==='WELCOME'||fromServer?.state==='SETUP_AUTOPAY')setProgress(fromServer);
   else if(fromServer?.state==='COMPLETE')openDashboard(fromServer);
  }).catch(e=>{if(active)setError(e?.message??'Plans are temporarily unavailable. Please try again.')});
  return()=>{active=false};
 },[progress.state,catalogAttempt]);
 function openDashboard(completed:TrialProgress){
  // The server already committed COMPLETE. Preserve the authenticated snapshot
  // and let the destination revalidate the session in the background.
  const company=session.company??{};
  saveLocalSessionSnapshot({...session,company:{...company,profile:{...(company.profile??{}),trialOnboarding:completed}}});
  try{window.localStorage.setItem('tcw:first-login-welcome:'+session.user.id,String(Date.now()))}catch{}
  window.location.replace('/dashboard');
 }
 async function save(action:'SELECT_PLAN'|'ACK_TRIAL_BILL'|'ENTER_WORKSPACE',plan?:Row){
  if(inFlight.current)return;
  inFlight.current=true;setBusy(true);setError('');
  try{
   const result=await api('subscription/trial-onboarding','POST',action==='SELECT_PLAN'?{action,plan:plan?.name,cycle}:{action},session.csrf);
   const next=result?.trialOnboarding;
   if(next?.state==='COMPLETE'){openDashboard(next);return;}
   if(next?.state!=='WELCOME'&&next?.state!=='SETUP_AUTOPAY')throw new Error('Your change could not be saved. Try again.');
   setProgress(next);
  }catch(e:any){setError(e.message??'Your change could not be saved. Try again.');}
  finally{inFlight.current=false;setBusy(false);}
 }
 async function signOut(){
  if(inFlight.current)return;
  inFlight.current=true;setBusy(true);setError('');
  try{await api('auth/logout','POST',{},session.csrf);clearLocalSessionState();window.location.replace('/login');}
  catch(e:any){setError(e.message??'Unable to sign out. Try again.');inFlight.current=false;setBusy(false);}
 }
 if(progress.state==='SETUP_AUTOPAY')return <TrialAutoPaySetup session={session} progress={progress} onVerified={next=>next.state==='COMPLETE'?openDashboard(next):setProgress(next)} onSignOut={signOut} signingOut={busy}/>;
 if(progress.state==='TRIAL_BILL')return <TrialBillReview bill={trialBill} progress={progress} busy={busy} error={error} onRetry={()=>setCatalogAttempt(n=>n+1)} onContinue={()=>void save('ACK_TRIAL_BILL')} onSignOut={()=>void signOut()}/>;
 if(progress.state==='WELCOME')return <TrialWorkspaceTour direct={progress.trialBillAcknowledged===true} name={session.user.name} busy={busy} error={error} onFinish={()=>void save('ENTER_WORKSPACE')} onSignOut={()=>void signOut()}/>;
 const plans:Row[]=(catalog?.plans??[]).filter((p:Row)=>trialKeys.includes(String(p.name)));
 const currency=String(session.company?.currency??'INR'),year=cycle==='YEARLY';
 const trialEnd=session.company?.expiresAt;
 return <main className="tcw-pricing trial-onboarding-plans" aria-labelledby="trial-onboarding-heading">
  <header className="pc-hero">
   <div><h1 id="trial-onboarding-heading">Subscription Plan</h1><p>Choose a plan for your workspace.</p></div>
   <div className="pc-cycle" role="group" aria-label="Billing Cycle"><button type="button" aria-pressed={!year} disabled={busy} onClick={()=>setCycle('MONTHLY')}>Monthly</button><button type="button" aria-pressed={year} disabled={busy} onClick={()=>setCycle('YEARLY')}>Yearly</button></div>
  </header>
  <section className="pc-current" aria-label="Trial and payment information">
   <div className="pc-current-details"><strong>Trial</strong>{catalog?.trialAutoPayRequired===true?<span>Choose Your Plan To Continue To Subscription Checkout.</span>:<>{trialEnd&&<small>Ends {displayDate(trialEnd)}</small>}<span>Your selection is saved for later. No payment is taken, and your current trial does not change.</span></>}</div>
  </section>
  {error&&<div className="pricing-feedback error trial-onboarding-error" role="alert"><span>{error}</span>{!catalog&&<button type="button" className="btn secondary small" onClick={()=>setCatalogAttempt(n=>n+1)}>Retry Plans</button>}</div>}
  {catalog&&plans.length>0?<PlanComparison plans={plans} cycle={cycle} currentPlan="" includeGst={catalog.pricesIncludeGst===true} rate={Number(catalog.gstPercent??18)} currency={currency} canPay={!busy} canCheckout={true} expired={false} planSelection onPick={plan=>void save('SELECT_PLAN',plan)} onContactSales={()=>{}}/>:catalog?<p role="status">No plans are available right now.</p>:!error&&<Loading/>}
  <footer className="trial-onboarding-footer"><button type="button" className="co-text" disabled={busy} onClick={()=>void signOut()}>Sign Out</button></footer>
 </main>;
}

const tourPages=[
 {title:'Set Up Your Company',icon:Layers,summary:'Add your company details and logo. Set up branches, departments and teams before adding employees.',module:'Settings · Organization'},
 {title:'Add Your People',icon:Users,summary:'Add employees, assign managers and give each user the right access. Employees see their own workspace.',module:'People · Users & Roles'},
 {title:'Manage Attendance And Time Off',icon:Clock3,summary:'Set shifts and attendance rules, review attendance records and approve leave requests.',module:'Attendance · Time Off'},
 {title:'Review Payroll And Performance',icon:Wallet,summary:'Review payroll and publish payslips when ready. Track goals, appraisals and reports where your plan includes them.',module:'Payroll · Goals · Appraisals · Reports'},
] as const;
function TrialWorkspaceTour({direct=false,name,busy,error,onFinish,onSignOut}:{direct?:boolean;name?:string;busy:boolean;error:string;onFinish:()=>void;onSignOut:()=>void}){
 const [step,setStep]=useState(direct?0:-1);
 const heading=useRef<HTMLHeadingElement>(null);
 const page=step<0?null:tourPages[step];
 const last=step===tourPages.length-1;
 const Icon=page?.icon??CheckCircle2;
 useEffect(()=>{heading.current?.focus()},[step]);
 return <main className="trial-onboarding-stage">
  <section className="trial-welcome trial-workspace-tour" aria-labelledby="trial-welcome-title">
   <span className="trial-welcome-icon"><Icon size={32} aria-hidden="true"/></span>
   {page&&<p className="trial-tour-progress">Step {step+1} Of {tourPages.length}</p>}
   <h1 id="trial-welcome-title" ref={heading} tabIndex={-1}>{page?.title??'Welcome To TCW HR Software'}</h1>
   {page?<><p className="trial-tour-description">{page.summary}</p><p className="trial-tour-module">{page.module}</p></>
    :<><p>{name?name+', your workspace is ready.':'Your workspace is ready.'}</p><p className="trial-welcome-muted">Take a quick tour of the main tools before opening your Dashboard.</p></>}
   {last&&<p className="trial-welcome-muted">Available Features Depend On Your Plan And Role.</p>}
   {error&&<p className="trial-onboarding-error" role="alert">{error}</p>}
   <div className="trial-tour-actions">
    {page&&(!direct||step>0)&&<button type="button" className="btn secondary" disabled={busy} onClick={()=>setStep(n=>n-1)}><ArrowLeft size={17} aria-hidden="true"/> Back</button>}
    <button type="button" className="btn primary" disabled={busy} onClick={()=>last?onFinish():setStep(n=>n+1)}>
     {last?(busy?'Opening Dashboard…':'Open Dashboard'):page?'Next':'Start Tour'} <ArrowRight size={17} aria-hidden="true"/>
    </button>
   </div>
   <button type="button" className="co-text trial-tour-signout" disabled={busy} onClick={onSignOut}>Sign Out</button>
  </section>
 </main>;
}

function PlanComparison({plans,currentPlan,cycle,includeGst,rate,currency,canPay,canCheckout,expired,onPick,onContactSales,planSelection=false}:{planSelection?:boolean;plans:Row[];currentPlan:string;cycle:string;includeGst:boolean;rate:number;currency:string;canPay:boolean;canCheckout:boolean;expired:boolean;onPick:(p:Row)=>void;onContactSales:()=>void}){
 const money=(n:number)=>currencyValue(n,currency),year=cycle==='YEARLY',discount=(p:Row)=>Number(year?p.yearlyDiscountPercent??p.discountPercent??0:p.monthlyDiscountPercent??0),features=(p:Row):string[]=>p.moduleFeatures??p.features??[];
 const card=(p:Row,i:number)=><article key={p.id??p.name} className={'pc-plan-card '+(i===1?'is-popular ':'')+(p.name===currentPlan?'is-current':'')}>
  {i===1&&<div className="pc-popular-ribbon">POPULAR</div>}
  <div className="pc-plan-card-head"><div className="pc-plan-name"><h2>{title(p.name)}</h2>{p.name===currentPlan&&<span>Current plan</span>}</div></div>
  <div className="pc-discount">{(year?p.yearlyListPrice:p.monthlyListPrice)>(year?p.yearlyPrice:p.monthlyPrice)&&<><del>{money(year?p.yearlyListPrice:p.monthlyListPrice)}</del><b>{discount(p)}% off</b></>}</div>
  <div className="pc-price">{(year?p.yearlyPrice:p.monthlyPrice)?<><strong>{money(year?p.yearlyPrice:p.monthlyPrice)}</strong><span>/{year?'year':'month'}</span></>:<strong>Unavailable</strong>}</div>
  <p className="pc-tax">{includeGst?'GST included':'Plus '+rate+'% GST · Billed '+(year?'yearly':'monthly')}</p>
  <button type="button" className={'pc-plan-action '+(p.name===currentPlan?'primary':'')} disabled={!(year?p.yearlyPrice:p.monthlyPrice)||!canPay||!canCheckout||(!planSelection&&isPlanDowngrade(currentPlan,p.name))} onClick={()=>onPick(p)}>{planSelection?'Select '+title(p.name):isPlanDowngrade(currentPlan,p.name)?'Choose plan':p.name===currentPlan?(expired?'Renew this plan':'Manage plan'):'Get started'}</button>
  <div className="pc-card-capacity"><span><Users size={14}/><strong>{p.employeeLimit}</strong> employees</span><span><Monitor size={14}/><strong>{p.deviceLimit}</strong> attendance devices</span></div>
  <h3>Plan features</h3><ul className="pc-card-features">{features(p).map(f=><li key={f}><Check size={15}/><span>{f}</span></li>)}</ul>
 </article>;
 return <section className="pc-comparison pc-plan-cards" aria-label="Subscription plans">
  <div className={'pc-card-grid'+(planSelection?' trial-onboarding-grid':'')}>{plans.map(card)}
   {!planSelection&&<article className="pc-plan-card pc-custom-card"><div className="pc-plan-card-head"><div className="pc-plan-name"><h2>Custom</h2><span>Tailored plan</span></div></div>
    <div className="pc-custom-price">Custom quote</div><button className="pc-plan-action pc-custom-action" disabled={!canPay} onClick={onContactSales}>Contact sales</button>
    <div className="pc-card-capacity"><span><Users size={14}/><strong>Custom</strong> employee limit</span><span><Monitor size={14}/><strong>Custom</strong> devices</span></div>
    <h3>Tailored for you</h3><ul className="pc-card-features">{['Flexible employee and device limits','Choose the modules you need','Dedicated support for your team','Custom billing options'].map(f=><li key={f}><Check size={15}/><span>{f}</span></li>)}</ul>
   </article>}
  </div>
 </section>;
}

function SubscriptionCheckout({data,blockedByMandate,selected,cycle,onCycle,onClose,onRefresh}:{data:Row;blockedByMandate:boolean;selected:Row;cycle:'MONTHLY'|'YEARLY';onCycle:(v:'MONTHLY'|'YEARLY')=>void;onClose:()=>void;onRefresh:()=>Promise<any>}){
 const productLogo=useProductLogo(),{session,mutate,can,currency}=useApp(),gateway=data.gateway??{},company=data.company??{},money=(n:number)=>currencyValue(n,currency);
 const [quote,setQuote]=useState<Row|null>(null),[checkout,setCheckout]=useState<Row|null>(null),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[reload,setReload]=useState(0);
 const request=useRef<Row>({}),generation=useRef(0),canPay=can('company','EDIT');
 const activeTerm=company.status!=='TRIAL'&&!billingLimited(company)&&Date.parse(company.expiresAt??'')>Date.now()&&selected.name===company.plan;
 const renewalDue=!!company.expiresAt&&Date.parse(company.expiresAt)<=Date.now();
 const autoPayAvailable=Boolean(renewalDue&&gateway.configured&&gateway.autoPayEnabled&&!blockedByMandate);
 const useAutoPay=autoPayAvailable;
 const awaitingRenewalChoice=activeTerm&&!useAutoPay;
 useEffect(()=>{const current=++generation.current;let active=true;setQuote(null);setError('');setConsent(false);setCheckout(null);request.current={plan:selected.name,cycle,kind:useAutoPay?'AUTOPAY':'ONETIME',requestKey:crypto.randomUUID()};if(!gateway.configured||!canPay||blockedByMandate||awaitingRenewalChoice)return;api('subscription/quote','POST',request.current,session.csrf).then(result=>{if(active&&current===generation.current)setQuote(result)}).catch(e=>{if(active&&current===generation.current)setError(e.message)});return()=>{active=false}},[selected.name,cycle,reload,gateway.configured,useAutoPay,canPay,session.csrf,awaitingRenewalChoice,blockedByMandate]);
 const detail=quote?.quote,year=cycle==='YEARLY',amount=year?selected.yearlyPrice:selected.monthlyPrice,original=year?selected.yearlyListPrice:selected.monthlyListPrice,selectedDiscount=Number(year?(selected.yearlyDiscountPercent??selected.discountPercent??0):(selected.monthlyDiscountPercent??0));

 const router=useRouter();
 async function pay(){if(!quote||!consent||busy)return;setBusy(true);setError('');try{const row=checkout??await api('subscription/gateway-checkout','POST',{...request.current,...(useAutoPay?{autopayConsent:true}:{})},session.csrf);setCheckout(row);void onRefresh().catch(()=>{});router.push('/subscription/payment/'+encodeURIComponent(row.id));}catch(e:any){if(/earlier payment is verified|payment status changed|quote expired|workspace changed/i.test(e.message??'')){if(/earlier payment is verified/i.test(e.message??''))window.dispatchEvent(new Event('tcw-subscription-updated'));await onRefresh().catch(()=>{});setReload(n=>n+1);}setError(e.message)}finally{setBusy(false)}}
 return <section className="tcw-checkout"><div className="co-plan"><button className="co-back" onClick={onClose}><ArrowLeft size={16}/> All plans</button><div className="co-brand"><img src={productLogo} alt=""/> TCW HR Software</div><h1>{detail?.upgrade?'Upgrade your workspace':activeTerm?'Review your renewal':billingLimited(company)&&selected.name===company.plan?'Renew your '+title(selected.name)+' plan':'Activate your '+title(selected.name)+' plan'}</h1><h2>{title(selected.name)} Plan</h2><div className="co-cycles" role="group" aria-label="Choose billing period">{(['MONTHLY','YEARLY'] as const).map(value=>{const annual=value==='YEARLY',price=annual?selected.yearlyPrice:selected.monthlyPrice,list=annual?selected.yearlyListPrice:selected.monthlyListPrice,discount=Number(annual?(selected.yearlyDiscountPercent??selected.discountPercent??0):(selected.monthlyDiscountPercent??0));return <button key={value} aria-pressed={cycle===value} className={cycle===value?'selected':''} disabled={busy||!!checkout||!price} onClick={()=>onCycle(value)}><span className="co-radio"/><span><strong>{annual?'Annual plan':'Monthly plan'}</strong><small>{annual?'One payment for a full year':'Flexible monthly billing'}</small>{list>price&&<em><del>{money(list)}</del><b>{discount}% off</b></em>}</span><span className="co-cycle-price"><strong>{price?money(price):'Unavailable'}</strong><small>/{annual?'year':'month'}</small></span></button>})}</div><h2 className="co-benefit-title">What you’ll unlock <ArrowRight size={17}/></h2><ul className="co-benefits">{(selected.moduleFeatures??selected.features??[]).map((f:string)=><li key={f}><Check size={16}/>{f}</li>)}<li><Users size={16}/> Up to {selected.employeeLimit} employees</li><li><Monitor size={16}/> {selected.deviceLimit} attendance devices</li></ul><p className="co-upgrade-policy"><ShieldCheck size={17}/> Move to a higher plan whenever you need. Downgrades are unavailable.</p></div>
 <div className="co-payment"><div className="co-payment-label"><span>ORDER REVIEW</span><strong>{title(selected.name)} · {year?'Yearly':'Monthly'}</strong></div><label className="co-billed">Billed to<input value={company.name??session.user.name} readOnly/><small>{company.code} · {session.user.email}</small></label><h2>Plan cost breakdown</h2>{detail?.upgrade&&detail.credit>0&&<div className="co-credit-summary"><div><span>Credit from your {title(company.plan)} plan</span><strong>−{money(detail.credit)}</strong></div><small>Unused paid time is deducted from the new plan total below. Your current plan stays active until payment is verified.</small></div>}

 {blockedByMandate?<p className="co-info">Check your existing AutoPay mandate before starting another payment.</p>:awaitingRenewalChoice?<p className="co-info">Your plan is active. Manual renewal opens after it ends.</p>:!gateway.configured?<p className="co-info">Online payments are being configured. Contact your administrator.</p>:!quote&&!error?<div className="co-quote-loading" role="status"><Loader2 size={18} className="pricing-spin"/> Calculating your payment…</div>:detail&&<><dl className="co-totals">{detail.estimatedPeriodStart&&detail.estimatedPeriodEnd&&<><div><dt>Expected start date</dt><dd>{displayDate(detail.estimatedPeriodStart)}</dd></div><div><dt>Expected end date</dt><dd>{displayDate(detail.estimatedPeriodEnd)}</dd></div></>}{original>amount&&<><div><dt>Original price</dt><dd><del>{money(original)}</del></dd></div><div className="co-saving"><dt>Discount ({selectedDiscount}%)</dt><dd>−{money(original-amount)}</dd></div></>}<div><dt>{year?'Yearly':'Monthly'} plan</dt><dd>{money(detail.recurring.subtotal)}</dd></div><div><dt>GST ({quote.gstPercent}%)</dt><dd>{money(detail.recurring.tax)}</dd></div>{detail.credit>0&&<div className="co-saving"><dt>Unused paid-time credit <small>Calculated from your verified receipt</small></dt><dd>−{money(detail.credit)}</dd></div>}<div className="co-total"><dt>{detail.dueToday===0?'Due on '+displayDate(new Date(detail.startAt*1000).toISOString()):'Total due today'}</dt><dd>{money(detail.dueToday===0?detail.recurring.amount:detail.dueToday)}</dd></div></dl>{detail.upgrade&&<p className="co-info">Your upgrade starts after verified payment and runs until {displayDate(detail.serviceEnd)}. The credit above replaces the unused part of your old paid term.</p>}<label className="co-consent"><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/><span>{useAutoPay?'I approve AutoPay setup for '+money(detail.recurring.amount)+' per '+(year?'year':'month')+' and will authorize the recurring mandate in Razorpay.':'I agree to the plan, credit, billing period and total shown above.'}</span></label><button className="co-subscribe" disabled={!consent||busy||!canPay} onClick={pay}>{busy?<Loader2 size={18} className="pricing-spin"/>:null}Continue to payment<ArrowRight size={17}/></button><small className="co-quote-valid">Quote valid for 10 minutes. {detail.credit>0&&'Credit is applied once, after payment verification.'}</small></>}
 {error&&<div className="pricing-feedback error" role="alert">{error}<button className="co-text" onClick={()=>setReload(n=>n+1)} disabled={busy||!!checkout}>Retry quote</button></div>}{checkout&&<a className="pricing-status-button" href={'/subscription/payment/'+checkout.id}>Open payment page</a>}<p className="co-footer"><ShieldCheck size={17}/> {useAutoPay?'Recurring charges start only after you approve the mandate in Razorpay. Manage or cancel it in Billing.':'No automatic debits. Renew manually when your plan ends.'} Invoices appear in Billing history.</p></div></section>;
}
export function SubscriptionGatewaySettings(){
 const{session,notify}=useApp(),[requestedMode,setMode]=useState<'TEST'|'LIVE'|null>(null),q=useData('system/billing-gateway'+(requestedMode?'?mode='+requestedMode:''),true,false),[keyId,setKeyId]=useState(''),[keySecret,setKeySecret]=useState(''),[webhookSecret,setWebhookSecret]=useState(''),[enabled,setEnabled]=useState(false),[autoPayEnabled,setAutoPayEnabled]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(false),[refreshing,setRefreshing]=useState(false),[editing,setEditing]=useState(false),[experience,setExperience]=useState<'STANDARD'|'CUSTOM'>('STANDARD');
 const mode:'TEST'|'LIVE'=requestedMode??q.data?.mode??'TEST';
 useEffect(()=>{if(q.data&&!editing){setKeyId(q.data.keyId??'');setExperience(q.data.checkoutExperience??'STANDARD');setEnabled(q.data.enabled&&q.data.activeMode===mode);setAutoPayEnabled(q.data.autoPayEnabled===true);setKeySecret('');setWebhookSecret('');}},[q.data,mode,editing]);
 const changed=keyId.trim()!==(q.data?.keyId??'')||!!keySecret||!!webhookSecret,verified=!!q.data?.webhookVerified&&!changed,hasCredentials=!!q.data?.hasCredentials,locked=hasCredentials&&!editing;
 useEffect(()=>{if(!hasCredentials||editing||verified)return;const timer=window.setInterval(()=>{q.refetch().catch(()=>{})},15000);return()=>window.clearInterval(timer)},[hasCredentials,editing,verified,q.refetch]);
 function cancelEdit(){setExperience(q.data?.checkoutExperience??'STANDARD');setKeyId(q.data?.keyId??'');setKeySecret('');setWebhookSecret('');setEnabled(q.data?.enabled&&q.data?.activeMode===mode);setAutoPayEnabled(q.data?.autoPayEnabled===true);setEditing(false);setError('');setSaved(false);}
 async function save(e:React.FormEvent){e.preventDefault();setError('');setSaved(false);if(!/^rzp_(test|live)_[A-Za-z0-9]+$/.test(keyId.trim())){setError('Paste the API Key ID beginning with rzp_test_ or rzp_live_. A razorpay.me payment link cannot be used here.');return;}if(!hasCredentials&&(!keySecret||webhookSecret.length<16)){setError('Enter the API Key Secret and create a Webhook Secret with at least 16 characters.');return;}setBusy(true);try{await api('system/billing-gateway','PUT',{mode,keyId:keyId.trim(),...(keySecret?{keySecret}:{}),...(webhookSecret?{webhookSecret}:{}),enabled,autoPayEnabled,checkoutExperience:'STANDARD',expectedRevision:q.data?.revision??null},session.csrf);setKeySecret('');setWebhookSecret('');await q.refetch();setEditing(false);setSaved(true);notify('Razorpay settings saved.');}catch(e:any){setError(e.message);}finally{setBusy(false);}}
 async function copy(value:string,label:string){try{await navigator.clipboard.writeText(value);notify(label+' copied.');}catch{setError('Copy was unavailable. Select and copy the value manually.');}}
 function generate(){const bytes=new Uint8Array(24);crypto.getRandomValues(bytes);setWebhookSecret(Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join(''));setSaved(false);}
 return <section className="ps-card ps-gateway" id="razorpay-gateway"><header className="ps-card-head"><span className="ps-icon"><CreditCard size={22}/></span><div><span className="ps-eyebrow">ONLINE PAYMENTS</span><h2>Razorpay checkout</h2></div><span className={'ps-status '+(hasCredentials?'ready':'')}>{hasCredentials?'Keys saved':'Setup needed'}</span></header>{q.isLoading?<Loading/>:q.error?<Failure error={q.error}/>:<form onSubmit={save}>
 <div className="ps-setup-progress" aria-label="Gateway setup progress"><span className={hasCredentials?'complete':''}>{hasCredentials?<CheckCircle2 size={16}/>:<span>1</span>} Keys saved</span><ChevronRight size={14}/><span className={verified?'complete':''}>{verified?<CheckCircle2 size={16}/>:<span>2</span>} Webhook verified</span></div>
 <div className="ps-card-body"><section className="ps-section"><div className="ps-section-heading"><span className="ps-section-number">01</span><div><h3>Account & credentials</h3></div><KeyRound size={19}/></div><div className="ps-mode-options" role="group" aria-label="Gateway mode">{(['TEST','LIVE'] as const).map(value=><button key={value} type="button" disabled={busy} aria-pressed={mode===value} className={mode===value?'selected':''} onClick={()=>{setMode(value);setEditing(false);setKeySecret('');setWebhookSecret('');setError('');setSaved(false);}}>{value==='TEST'?<FlaskConical size={20}/>:<Radio size={20}/>}<span><strong>{value==='TEST'?'Test mode':'Live mode'}</strong><small>{value==='TEST'?'Sandbox payments':'Real customer payments'}</small></span><i/></button>)}</div>
 {locked?<div className="ps-saved-account"><div className="ps-saved-banner"><CheckCircle2 size={20}/><div><strong>{mode==='LIVE'?'Live':'Test'} configuration saved</strong><p>Your credentials are retained securely. Edit only when you need to change them.</p></div><button type="button" className="ps-text-button" onClick={()=>{setEditing(true);setSaved(false);}}><Pencil size={14}/>Edit settings</button></div><dl><div><dt>API Key ID</dt><dd>{q.data?.keyId}</dd></div><div><dt>API Key Secret</dt><dd><LockKeyhole size={13}/>Saved securely</dd></div><div><dt>Webhook Secret</dt><dd><LockKeyhole size={13}/>Saved securely</dd></div><div><dt>Checkout</dt><dd>{enabled?'Enabled':'Disabled'}</dd></div></dl></div>:<div className="ps-fields"><label className="ps-field ps-full">Razorpay Key ID<input required autoComplete="off" spellCheck={false} value={keyId} onChange={e=>{setKeyId(e.target.value);setSaved(false);}} placeholder={mode==='TEST'?'rzp_test_…':'rzp_live_…'}/><small>Copy the API Key ID from Razorpay. Do not enter your razorpay.me link.</small></label><label className="ps-field">API Key Secret<PasswordField autoComplete="new-password" required={!hasCredentials} minLength={8} value={keySecret} onChange={e=>{setKeySecret(e.target.value);setSaved(false);}} placeholder={hasCredentials?'Saved securely':'Paste your API secret'}/><small>{hasCredentials?'Leave blank to keep the saved secret.':'Use the full secret supplied with your API Key ID.'}</small></label><div className="ps-field"><label htmlFor="ps-webhook-secret">Webhook Secret</label><PasswordField id="ps-webhook-secret" autoComplete="new-password" required={!hasCredentials} minLength={16} value={webhookSecret} onChange={e=>{setWebhookSecret(e.target.value);setSaved(false);}} placeholder={hasCredentials?'Saved securely':'Create a secret — 16+ characters'}/><small>Use the same secret in the Razorpay webhook.</small><div className="ps-secret-actions"><button type="button" onClick={generate}><Sparkles size={13}/>{hasCredentials?'Generate replacement':'Generate secret'}</button>{webhookSecret&&<button type="button" onClick={()=>copy(webhookSecret,'Webhook secret')}><Copy size={13}/>Copy secret</button>}</div></div></div>}</section>
 <section className="ps-section"><div className="ps-section-heading"><span className="ps-section-number">02</span><div><h3>Checkout</h3></div><RefreshCw size={19}/></div><div className="ps-webhook-state verified"><span className="ps-state-icon"><ShieldCheck size={20}/></span><div><strong>Razorpay secure checkout</strong><p>Customers choose UPI, cards, netbanking and other enabled methods in the Razorpay payment window. TCW keeps the plan review, verified receipt and invoice.</p></div></div><div className="ps-toggle-list"><label className="ps-toggle"><input type="checkbox" checked={enabled} disabled={locked} onChange={e=>{setEnabled(e.target.checked);setSaved(false);}}/><span><strong>Enable checkout in {mode.toLowerCase()} mode</strong><small>{mode==='LIVE'?'Allow real payments using the saved live keys.':'Offer sandbox checkout for testing.'}</small></span></label><label className="ps-toggle"><input type="checkbox" checked={autoPayEnabled} disabled={locked||!verified||!enabled} onChange={e=>{setAutoPayEnabled(e.target.checked);setSaved(false);}}/><span><strong>Offer AutoPay at checkout</strong><small>AutoPay is the default renewal method for eligible checkouts. Customers approve the recurring mandate in Razorpay. Enable only after the webhook is verified. Supports UPI, cards and bank e-mandates.</small></span></label></div></section>
 <section className="ps-section ps-webhook-section"><div className="ps-section-heading"><span className="ps-section-number">03</span><div><h3>Webhook connection</h3></div><Webhook size={20}/></div>{q.data?.webhookUrl?<><div className="ps-url-label"><strong>Webhook URL</strong><span>Use in Razorpay → Webhooks</span></div><div className="ps-url"><code>{q.data.webhookUrl}</code><button type="button" aria-label="Copy webhook URL" onClick={()=>copy(q.data.webhookUrl,'Webhook URL')}><Copy size={17}/><span>Copy URL</span></button></div><div className={'ps-webhook-state '+(verified?'verified':'')}><span className="ps-state-icon">{verified?<CheckCircle2 size={20}/>:<Clock3 size={20}/>}</span><div><strong>{changed?'Save your changes first':verified?'Signed webhook received':'Waiting for a signed webhook'}</strong><p>{changed?'Saving new credentials creates a new webhook configuration. Copy the URL shown after saving.':verified?'The signature has been verified. Payment status can sync through this webhook.':'No signed delivery has been recorded for this configuration. Saving API keys or completing a checkout does not send a webhook. In Razorpay, open '+(mode==='LIVE'?'Live':'Test')+' mode, register the exact URL above and use the same Webhook Secret. Check its delivery log for the response code.'}</p></div></div><div className="ps-webhook-diagnostics"><span>Signed events: <strong>{q.data?.signedEventCount??0}</strong></span><span>Last received: <strong>{q.data?.lastSignedAt?new Date(q.data.lastSignedAt).toLocaleString('en-IN'):'Not received yet'}</strong></span><small>Status checks automatically every 15 seconds while waiting. A 2xx delivery indicates success; 403 indicates a signature/security rejection, 404 an incorrect URL and 5xx a server failure. The response body identifies the exact cause.</small></div><button type="button" className="ps-text-button" disabled={refreshing||changed} onClick={async()=>{setRefreshing(true);try{await q.refetch();}finally{setRefreshing(false);}}}><RefreshCw size={15} className={refreshing?'pricing-spin':''}/>{refreshing?'Checking…':'Refresh webhook status'}</button><p className="ps-event-hint">Events: <code>payment.captured</code>, <code>payment.failed</code> and subscription lifecycle events. Use the same Test or Live mode in both places.</p></>:<div className="ps-webhook-empty"><Webhook size={28}/><strong>Your webhook URL will appear here</strong><p>Save the credentials above first. Then copy the complete URL into Razorpay.</p></div>}</section>
 {error&&<div className="ps-error" role="alert"><X size={17}/>{error}</div>}{saved&&<div className="ps-success" role="status"><CheckCircle2 size={17}/>Settings saved successfully.</div>}
 </div><footer className="ps-save-bar"><span><LockKeyhole size={15}/> Secrets are encrypted and never shown again.</span>{locked?<button type="button" className="ps-button" onClick={()=>{setEditing(true);setSaved(false);}}><Pencil size={16}/>Edit settings</button>:<div className="ps-save-actions">{hasCredentials&&<button type="button" className="ps-cancel" disabled={busy} onClick={cancelEdit}>Cancel</button>}<button className="ps-button" disabled={busy}>{busy?<Loader2 size={16} className="pricing-spin"/>:<Check size={16}/>} {busy?'Saving…':'Save gateway settings'}</button></div>}</footer></form>}</section>;
}

function ContactSales({cycle,onClose}:{cycle:'MONTHLY'|'YEARLY';onClose:()=>void}){
 const{session,mutate}=useApp(),[name,setName]=useState(session.user.name??''),[email,setEmail]=useState(session.user.email??''),[phone,setPhone]=useState(''),[employees,setEmployees]=useState(''),[requirements,setRequirements]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<Row|null>(null);
 async function submit(e:React.FormEvent){e.preventDefault();if(busy)return;setBusy(true);setError('');try{setResult(await mutate('subscription/contact-sales','POST',{contactName:name.trim(),email:email.trim(),phone:phone.trim(),employees:Number(employees),requirements:requirements.trim(),cycle}));}catch(e:any){setError(e.message);}finally{setBusy(false);}}
 return <Modal title="Contact Sales Team" onClose={onClose} className="pricing-sales-modal"><div className="modal-body">{result?<div className="pricing-sales-success" role="status"><CheckCircle2 size={36}/><h3>Request received</h3><p>{result.message}</p><small>Reference: {result.reference}</small><button className="btn primary" onClick={onClose}>Done</button></div>:<form className="pricing-sales-form" onSubmit={submit}><p>Tell us what your team needs. Your request will appear in the sales team's Leads queue for a custom quote.</p><label>Your name<input required maxLength={120} autoComplete="name" value={name} onChange={e=>setName(e.target.value)}/></label><label>Work email<input required type="email" maxLength={200} autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Phone (optional)<input type="tel" maxLength={40} autoComplete="tel" value={phone} onChange={e=>setPhone(e.target.value)}/></label><label>Number of employees<input required type="number" min={1} max={1000000} step={1} value={employees} onChange={e=>setEmployees(e.target.value)}/></label><label>Your requirements<textarea required minLength={10} maxLength={3000} rows={4} value={requirements} onChange={e=>setRequirements(e.target.value)} placeholder="Modules, workflows, integrations and customization…"/></label><small>Billing preference: {cycle==='YEARLY'?'Yearly':'Monthly'}. Final scope and pricing will be agreed with sales.</small>{error&&<p className="form-error" role="alert">{error}</p>}<div className="form-footer"><button type="button" className="btn secondary" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>{busy?'Submitting…':'Request a custom quote'}</button></div></form>}</div></Modal>;
}
