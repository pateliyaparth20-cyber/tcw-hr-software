'use client';
import React,{useEffect,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {ArrowLeft,ArrowRight,CheckCircle2,Clock3,Download,CreditCard,Loader2,LockKeyhole,ShieldCheck,Wallet,Smartphone,Landmark,QrCode,Pencil,Save,Users,Monitor} from 'lucide-react';
import {api,useApp,useData,Loading,Failure,currencyValue,displayDate} from './core';
import {checkedPayment,checkedSubscriptionPayment,paymentSdk} from './payment-provider';
import type {Row} from './config';
import {useProductLogo} from './product-logo';
import {checkoutMarket,countryCodes,countryLabel,isCountryCode} from '../market-country';
import './subscription-payment.css';
const billingCountries=countryCodes.map(code=>({code,label:countryLabel(code)})).sort((a,b)=>a.label.localeCompare(b.label,'en'));
const planTitle=(v:string)=>v.charAt(0)+v.slice(1).toLowerCase();
const customerFields=[
 {key:'name',label:'Full name',autoComplete:'name',type:'text',maxLength:120,placeholder:'Name on the payment'},
 {key:'phone',label:'Phone number',autoComplete:'tel',type:'tel',maxLength:30,placeholder:'+91 98765 43210'},
 {key:'email',label:'Email address',autoComplete:'email',type:'email',maxLength:200,placeholder:'you@company.com'},
 {key:'address',label:'Billing address',autoComplete:'street-address',type:'text',maxLength:1000,placeholder:'Street, city, state and postal code'},
 {key:'countryCode',label:'Billing country',autoComplete:'country',type:'select',maxLength:2,placeholder:''},
] as const;
type CustomerField=typeof customerFields[number]['key'];
type Customer=Record<CustomerField,string>;
type CustomerErrors=Partial<Customer>;
const emptyCustomer:Customer={name:'',phone:'',email:'',address:'',countryCode:''};

function checkoutPhone(value:string,country:string){
 const phone=value.trim();
 if(!/^\+?[\d().\s-]+$/.test(phone))return '';
 const digits=phone.replace(/\D/g,'');
 if(phone.startsWith('+'))return /^[1-9]\d{7,14}$/.test(digits)?'+'+digits:'';
 if(country!=='IN')return '';
 if(/^91\d{10}$/.test(digits))return '+'+digits;
 if(/^0?\d{10}$/.test(digits))return '+91'+digits.slice(-10);
 return '';
}
function customerErrors(customer:Customer):CustomerErrors{
 const errors:CustomerErrors={};
 if(customer.name.trim().length<2)errors.name='Enter your full name.';
 if(!checkoutPhone(customer.phone,customer.countryCode))errors.phone=customer.phone.trim()?'Enter a valid mobile number with its country code.':'Enter a mobile number.';
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email.trim()))errors.email='Enter a valid email address.';
 if(!isCountryCode(customer.countryCode))errors.countryCode='Choose your billing country.';
 if(customer.address.trim().length<5)errors.address='Enter your billing address.';
 return errors;
}

export function SubscriptionPayment({checkoutId}:{checkoutId:string}){
 const productLogo=useProductLogo(),router=useRouter(),{session,can}=useApp(),q=useData('subscription/checkout/'+checkoutId),row=q.data as Row|undefined;
 const [error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[ready,setReady]=useState(false),[downloading,setDownloading]=useState(false),[attempted,setAttempted]=useState(false),[preferredMethod,setSelectedMethod]=useState<'upi'|'card'|'netbanking'|'wallet'>('upi');
 const [draft,setDraft]=useState<Customer|null>(null),[savedCustomer,setSavedCustomer]=useState<Customer|null>(null);
 const [fieldErrors,setFieldErrors]=useState<CustomerErrors>({}),[focusField,setFocusField]=useState<{key:CustomerField}|null>(null);
 const [savingCustomer,setSavingCustomer]=useState(false);
 const sdk=useRef<any>(null),customerForm=useRef<HTMLFormElement>(null),alive=useRef(true),checking=useRef(false),sending=useRef(false),canPay=can('company','EDIT');
 const mandateAuthorized=row?.kind==='AUTOPAY'&&['active','authenticated'].includes(row?.mandateStatus)&&!row?.cancelScheduled;
 const setupOnly=row?.kind==='AUTOPAY'&&row?.quote?.dueToday===0;
 const currency=row?.currency??'INR';
 const money=(n:number)=>currencyValue(n,currency),verified=row?.verified===true,expired=!!row?.quote?.upgrade&&new Date(row.quote.validUntil).getTime()<Date.now();
 const customer:Customer=draft??savedCustomer??{...emptyCustomer,...row?.customer?.billingContact,countryCode:row?.market?.billingCountry??''};
 const availableMethods:readonly string[]=checkoutMarket(customer.countryCode||null).methods;
 const selectedMethod=availableMethods.includes(preferredMethod)?preferredMethod:'card';
 const editingCustomer=canPay&&!verified&&(draft!==null||Object.keys(customerErrors(customer)).length>0);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[]);
 useEffect(()=>{setDraft(null);setSavedCustomer(null);setFieldErrors({});setFocusField(null);setAttempted(false);},[checkoutId]);
 useEffect(()=>{
  if(!focusField||!editingCustomer)return;
  const field=customerForm.current?.elements.namedItem(focusField.key);
  if(field instanceof HTMLElement){field.focus({preventScroll:true});field.scrollIntoView({block:'center'});}
 },[focusField,editingCustomer]);

 function editField(key:CustomerField,value:string){
  setDraft({...customer,[key]:value});
  setFieldErrors(previous=>({...previous,[key]:undefined}));
 }
 function validatedCustomer(){
  const errors=customerErrors(customer);
  const first=customerFields.find(field=>errors[field.key]);
  setFieldErrors(errors);
  if(first){
   setDraft(customer);
   setFocusField({key:first.key});
   return null;
  }
  return {name:customer.name.trim(),phone:checkoutPhone(customer.phone,customer.countryCode),email:customer.email.trim(),address:customer.address.trim(),countryCode:customer.countryCode};
 }
 async function persistCustomer(contact:Customer){
  setSavingCustomer(true);
  try{
   const result=await api('company/billing-details','PATCH',contact,session.csrf);
   setSavedCustomer(result.billingContact??contact);
   setDraft(null);
  }finally{setSavingCustomer(false);}
 }
 async function saveCustomer(e:React.FormEvent){
  e.preventDefault();
  if(savingCustomer||sending.current)return;
  setError('');
  const contact=validatedCustomer();
  if(!contact)return;
  try{await persistCustomer(contact);setMessage('Billing details saved for your next checkout.');}
  catch(e:any){setError(e.message??'Could not save billing details. Try again.');}
 }
 async function refresh(){if(checking.current||!canPay)return;checking.current=true;try{const result=await api('subscription/gateway-status','POST',{checkoutId},session.csrf);if(result.status==='PAID')window.dispatchEvent(new Event('tcw-subscription-updated'));if(alive.current){setMessage(result.message??'Waiting for bank confirmation.');await q.refetch();}}catch(e:any){if(alive.current)setError(e.message)}finally{checking.current=false}}
 useEffect(()=>{
  if(!row||verified||mandateAuthorized||!row.providerRef||row.state!=='READY'||!canPay||expired)return;
  let active=true;setReady(false);setError('');
  paymentSdk('STANDARD').then(Constructor=>{
   if(!active)return;
   sdk.current=Constructor;
   setReady(true);
  }).catch(e=>{if(active)setError(e.message)});
  return()=>{active=false;sdk.current=null};
 },[row?.id,row?.providerRef,row?.state,verified,mandateAuthorized,canPay,expired]);
 useEffect(()=>{if(!row||verified||!canPay||!row.providerRef)return;const timer=setInterval(()=>{if(document.visibilityState==='visible')void refresh()},10000);return()=>clearInterval(timer)},[row?.id,row?.providerRef,verified,canPay]);
 async function pay(){
  if(busy||savingCustomer||sending.current||!row||verified||mandateAuthorized||!canPay||expired)return;
  setError('');setMessage('');
  const contact=validatedCustomer();
  const Constructor=sdk.current;
  if(!contact||!ready||!Constructor)return;
  sending.current=true;setBusy(true);
  const finish=()=>{sending.current=false;if(alive.current)setBusy(false);};
  try{
   {const status=await api('subscription/gateway-status','POST',{checkoutId},session.csrf);if(['PAID','TEST_PAID','MANDATE_AUTHORIZED'].includes(status.status)){if(status.status==='PAID')window.dispatchEvent(new Event('tcw-subscription-updated'));await q.refetch();finish();return;}}
   if(draft||!row.market?.billingCountry)await persistCustomer(contact);
   const methodName={upi:'UPI',card:'card',netbanking:'netbanking',wallet:'wallet'}[selectedMethod];
   const instance=new Constructor({
    key:row.keyId,name:'TCW HR Software',description:planTitle(row.planName)+' plan',
    ...(row.kind==='AUTOPAY'?{subscription_id:row.providerRef}:{order_id:row.providerRef,amount:row.amount,currency}),
    redirect:false,prefill:{name:contact.name,email:contact.email,contact:contact.phone},theme:{color:'#7c3aed'},
    ...(selectedMethod==='upi'?{}:{config:{display:{blocks:{selected:{name:'Pay with '+methodName,instruments:[{method:selectedMethod}]}},sequence:['block.selected'],preferences:{show_default_blocks:false}}}}),
    handler:async(response:any)=>{
     try{
      const checked=row.kind==='AUTOPAY'?checkedSubscriptionPayment(response,row.providerRef):checkedPayment(response,row.providerRef);
      const result=await api('subscription/gateway-verify','POST',{checkoutId,paymentId:checked.razorpay_payment_id,signature:checked.razorpay_signature},session.csrf);
      if(result.status==='PAID')window.dispatchEvent(new Event('tcw-subscription-updated'));
      if(alive.current){setMessage(result.message??'Checking the result with Razorpay…');await q.refetch();}
     }catch(e:any){if(alive.current)setError(e.message);}finally{finish();}
    },
    modal:{ondismiss:()=>{finish();if(alive.current)setMessage('Payment window closed. Check status if your account was debited.');}}
   });
   instance.on('payment.failed',(response:any)=>{
    finish();
    if(alive.current)setError(String(response?.error?.description??response?.description??response?.message??'Payment was not completed. Check its status before retrying.'));
   });
   setAttempted(true);instance.open();
  }catch(e:any){finish();if(alive.current)setError(e.message);}
 }
 async function download(){const invoice=row?.receipt?.invoice;if(!invoice)return;setDownloading(true);try{const response=await fetch('/api/subscription/invoices/'+encodeURIComponent(invoice.id)+'/download',{credentials:'same-origin',cache:'no-store'});if(!response.ok||!response.headers.get('content-type')?.includes('application/pdf'))throw new Error('Invoice could not be downloaded. Try again shortly.');const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;link.download=invoice.number+'.pdf';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000)}catch(e:any){setError(e.message)}finally{setDownloading(false)}}
 if(q.isLoading)return <Loading/>;if(q.error)return <Failure error={q.error}/>;if(!row)return null;
 const receipt=row.receipt,test=row.mode==='TEST',review=row.reviewRequired===true;
 return <section className="tcw-pay-page">
  <header className="tp-header"><button type="button" onClick={()=>router.push('/subscription')} aria-label="Back to plans"><ArrowLeft size={15}/></button><span>Subscription <i>/</i> <strong>{verified?'Receipt':'Checkout'}</strong></span><div className="tp-brand"><img src={productLogo} alt=""/>TCW HR</div></header>
  <div className="tp-layout"><aside className="tp-summary">
   <h1>Order summary <small>1 plan</small></h1>
   <div className="tp-plan-item"><div className="tp-plan-art"><img src={productLogo} alt="TCW HR Software"/></div><div><h2>{planTitle(row.planName)} plan</h2><p>TCW HR Software</p><span>{row.cycle==='YEARLY'?'Annual subscription':'Monthly subscription'}</span></div><strong>{money(row.quote?.recurring?.amount??row.renewalAmount??row.amount)}</strong></div><section className="tp-customer-details" aria-label="Customer details">
    <header><h2>Customer details</h2>{canPay&&!editingCustomer&&!verified&&<button type="button" onClick={()=>setDraft(customer)}><Pencil size={13}/> Edit</button>}</header>
    {editingCustomer?<form ref={customerForm} className="tp-customer-form" onSubmit={saveCustomer} noValidate>
     <div className="tp-customer-fields">{customerFields.map(field=>{
      const fieldError=fieldErrors[field.key],errorId='tp-customer-'+field.key+'-error';
      const props={name:field.key,autoComplete:field.autoComplete,required:true,maxLength:field.maxLength,value:customer[field.key],onChange:(e:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement>)=>editField(field.key,e.target.value),placeholder:field.placeholder,'aria-invalid':!!fieldError,'aria-describedby':fieldError?errorId:undefined};
      return <label key={field.key} className={field.key==='address'?'tp-address-field':undefined}>{field.label}
       {field.key==='countryCode'?<select name={props.name} autoComplete={props.autoComplete} required value={props.value} onChange={props.onChange} aria-invalid={props['aria-invalid']} aria-describedby={props['aria-describedby']}><option value="">Select country</option>{billingCountries.map(c=><option value={c.code} key={c.code}>{c.label}</option>)}</select>:field.key==='address'?<textarea {...props} rows={2}/>:<input {...props} type={field.type}/>}
       {fieldError&&<span id={errorId} className="tp-field-error">{fieldError}</span>}
      </label>;
     })}</div>
     <div className="tp-customer-actions"><span>Saved securely for your next payment.</span><button type="submit" disabled={savingCustomer||busy}>{savingCustomer?<Loader2 size={14} className="pricing-spin"/>:<Save size={14}/>}Save details</button></div>
    </form>:<dl className="tp-customer-values">{customerFields.map(field=><div key={field.key}><dt>{field.key==='name'?'Name':field.key==='phone'?'Phone':field.key==='email'?'Email':field.label}</dt><dd>{field.key==='countryCode'&&customer.countryCode?countryLabel(customer.countryCode):customer[field.key]||'—'}</dd></div>)}</dl>}
   </section>
   <div className="tp-included"><CheckCircle2 size={17}/><div><strong>Your workspace, ready for work</strong></div></div>
   <dl className="tp-breakdown"><div><dt>Plan subtotal</dt><dd>{money(row.quote?.recurring?.subtotal??row.subtotal)}</dd></div><div><dt>GST</dt><dd>{money(row.quote?.recurring?.tax??row.tax)}</dd></div>{row.quote?.credit>0&&<div className="tp-credit"><dt>Unused plan credit</dt><dd>−{money(row.quote.credit)}</dd></div>}<div className="tp-total"><dt>{verified?'Amount paid':'Total due today'}</dt><dd>{money(verified?receipt.amount:setupOnly?0:row.amount)}</dd></div></dl>
   {!verified&&row.quote?.estimatedPeriodStart&&row.quote?.estimatedPeriodEnd&&<dl className="tp-breakdown" aria-label="Expected subscription period"><div><dt>Expected start date</dt><dd>{displayDate(row.quote.estimatedPeriodStart)}</dd></div><div><dt>Expected end date</dt><dd>{displayDate(row.quote.estimatedPeriodEnd)}</dd></div></dl>}
   <div className="tp-renewal"><Clock3 size={16}/><div><strong>{row.cycle==='YEARLY'?'Billed yearly':'Billed monthly'}</strong><p>{row.kind==='AUTOPAY'?'Recurring renewal after you approve the Razorpay mandate.':'Manual renewal. No automatic debits.'}</p></div></div>
   <div className="tp-help"><span>Made for your people.</span></div>
  </aside><main className="tp-main">
   {test&&<div className="tp-test">TEST MODE · No real charge or live plan activation</div>}
{verified?<div className="tp-receipt"><div className="tp-success-icon"><CheckCircle2 size={38}/></div><span className="tp-eyebrow">{test?'SANDBOX RECEIPT':review?'PAYMENT RECEIVED':'PAYMENT COMPLETE'}</span><h2>{test?'Test payment verified':review?'Payment needs a review':'Congratulations! Your plan is active'}</h2><p>{test?'Your test succeeded. It does not change your live subscription or create a production invoice.':review?'We received your payment, but your workspace changed during checkout. Contact support to apply the correct plan.':'Welcome to TCW HR. Your '+planTitle(row.planName)+' plan is active. Here is what you can start using.'}</p>{!test&&!review&&<section className="tp-activated-plan" aria-label="Activated plan details"><h3>{planTitle(row.planName)} plan includes</h3><ul>{(row.planDetails?.features??[]).map((feature:string)=><li key={feature}><CheckCircle2 size={14}/>{feature}</li>)}</ul><div className="tp-activated-limits"><span><Users size={15}/> Up to {row.planDetails?.employeeLimit??'—'} employees</span><span><Monitor size={15}/> {row.planDetails?.deviceLimit??'—'} attendance devices</span></div></section>}<dl><div><dt>Payment reference</dt><dd>{receipt.paymentId}</dd></div><div><dt>Received</dt><dd>{displayDate(receipt.createdAt)}</dd></div>{!test&&!review&&<div><dt>Plan period</dt><dd>{displayDate(receipt.periodStart)} – {displayDate(receipt.periodEnd)}</dd></div>}{receipt.invoice&&<div><dt>Invoice</dt><dd>{receipt.invoice.number}</dd></div>}</dl>{receipt.invoice&&<button className="tp-primary" onClick={download} disabled={downloading}><Download size={17}/>{downloading?'Preparing invoice…':'Download invoice PDF'}</button>}<button className="tp-secondary" onClick={()=>router.push('/subscription')}>Back to plans & billing <ArrowRight size={16}/></button></div>:<>
    <div className="tp-checkout-label"><LockKeyhole size={13}/> Secure checkout</div><h2>Payment details</h2><p className="tp-description">{customer.countryCode&&customer.countryCode!=='IN'?'This checkout is charged in INR. International card acceptance depends on your card and the payment provider.':'Choose a payment method to continue through Razorpay.'}</p>

    <section className="tp-payment-choice" aria-label="Choose a payment method"><div className="tp-method-heading"><div><LockKeyhole size={15}/><strong>Choose how you want to pay</strong></div><span>SECURE CHECKOUT</span></div><div className="tp-method-grid tp-method-options" role="radiogroup" aria-label="Payment method">{([{id:'upi',label:'UPI',detail:'UPI apps or QR',Icon:Smartphone,marks:['googlepay','bhim','paytm']},{id:'card',label:'Card',detail:'Credit or debit card',Icon:CreditCard,marks:['visa','mastercard','rupay']},{id:'netbanking',label:'Netbanking',detail:'Pay through your bank',Icon:Landmark,marks:[]},{id:'wallet',label:'Wallet',detail:'Use a supported wallet',Icon:Wallet,marks:['paytm','amazonpay']}] as const).filter(method=>availableMethods.includes(method.id)&&(row.kind!=='AUTOPAY'||method.id!=='wallet')).map(method=>{const Icon=method.Icon,active=selectedMethod===method.id;return <button key={method.id} type="button" role="radio" aria-checked={active} className={active?'selected':''} disabled={busy} onClick={()=>{setSelectedMethod(method.id);setError('');setMessage('')}}><span className="tp-method-icon"><Icon size={18}/></span><span className="tp-method-copy"><strong>{method.label}</strong><small>{method.detail}</small></span><span className="tp-method-marks">{method.marks.map(mark=>['googlepay','paytm','bhim','amazonpay','visa','mastercard'].includes(mark)?<img key={mark} src={'/payment-logos/'+mark+'.svg'} alt={mark==='googlepay'?'Google Pay':mark==='paytm'?'Paytm':mark==='bhim'?'BHIM':mark==='amazonpay'?'Amazon Pay':mark==='visa'?'Visa':'Mastercard'}/>:<b key={mark} className={mark.toLowerCase()}>{mark==='rupay'?'RuPay':'Wallets'}</b>)}</span></button>})}</div>{selectedMethod==='upi'?<div className="tp-method-guidance"><span className="tp-guidance-icon"><QrCode size={17}/></span><div><strong>{row.kind==='AUTOPAY'?'UPI AutoPay mandate':'UPI app or QR code'}</strong><p>{row.kind==='AUTOPAY'?'On desktop, scan the QR in Razorpay’s UPI checkout. On mobile, open a supported UPI app and approve the recurring mandate for your '+(row.cycle==='YEARLY'?'yearly':'monthly')+' plan. The mandate can be cancelled later.':'On desktop, scan the checkout QR code with your UPI app. On mobile, choose a supported UPI app to continue.'}</p></div></div>:<div className="tp-method-guidance"><span className="tp-guidance-icon">{selectedMethod==='card'?<CreditCard size={17}/>:selectedMethod==='netbanking'?<Landmark size={17}/>:<Wallet size={17}/>}</span><div><strong>{row.kind==='AUTOPAY'?(selectedMethod==='card'?'Card renewal mandate':selectedMethod==='netbanking'?'Netbanking e-mandate':'UPI AutoPay mandate'):selectedMethod==='card'?'Cards supported by your bank':selectedMethod==='netbanking'?'Choose your bank in Razorpay':'Wallets enabled on your Razorpay account'}</strong><p>{row.kind==='AUTOPAY'?'Approve recurring payments for your '+(row.cycle==='YEARLY'?'yearly':'monthly')+' plan in Razorpay. You can cancel the mandate later.':'Razorpay will show the payment options enabled for this account.'}</p></div></div>}<p className="tp-method-note">{row.kind==='AUTOPAY'?'Auto Pay starts only after you approve the recurring mandate in your selected payment app.':'Payment completes securely in Razorpay. Your plan activates after the payment is verified.'}</p></section>
    {mandateAuthorized?<div className="tp-pending" role="status"><CheckCircle2 size={24}/><h3>AutoPay authorized</h3><p>{row.startAt?'First renewal is scheduled from '+displayDate(new Date(row.startAt*1000).toISOString())+'.':'Your plan updates after the first subscription charge is verified.'}</p><button type="button" className="tp-secondary" onClick={()=>router.push('/subscription')}>Back to Subscription</button></div>:row.state!=='READY'||expired?<div className="tp-pending"><Clock3 size={24}/><h3>{row.state==='ABANDONED'?'Checkout replaced':expired?'Quote expired':'Awaiting payment confirmation'}</h3><p>{expired?'Review a fresh quote before paying. Your current plan is unchanged.':row.state==='ABANDONED'?'Return to plans to review a new checkout.':'Waiting for your payment provider to confirm the result.'}</p></div>:<><div className="tp-pay-total"><span>Due today ({currency})</span><strong>{money(setupOnly?0:row.amount)}</strong></div><button className="tp-primary" onClick={pay} disabled={busy||savingCustomer||!canPay||!ready&&!editingCustomer}>{busy||!ready&&!editingCustomer?<Loader2 size={16} className="pricing-spin"/>:null}{editingCustomer?'Continue to payment':!ready?'Preparing secure checkout…':busy?'Payment window open…':(attempted?'Try payment again':'Continue with '+({upi:'UPI',card:'card',netbanking:'netbanking',wallet:'wallet'} as Record<string,string>)[selectedMethod])+(setupOnly?'':' · '+money(row.amount))}<LockKeyhole size={14}/></button><p className="tp-next-note">{'Razorpay opens next. Your plan starts after payment is verified.'}</p></>}
    {(expired||row.state==='ABANDONED')&&<button className="tp-secondary" onClick={()=>router.push('/subscription')}>Review plans <ArrowRight size={15}/></button>}

   </>}
   {message&&!verified&&<p className="tp-message" role="status">{message}</p>}{error&&<p className="tp-alert" role="alert">{error}</p>}
   <footer className="tp-powered"><ShieldCheck size={13}/> Secured by Razorpay <i>·</i> TCW HR Software</footer>
  </main></div>
 </section>;
}
