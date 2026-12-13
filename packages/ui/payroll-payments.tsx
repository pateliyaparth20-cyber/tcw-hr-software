'use client';
import {PasswordField} from './password-field';
import React,{useEffect,useState} from 'react';
import {CalendarClock,Landmark,ShieldCheck,Wallet,FileDown,CheckCircle2,AlertCircle,Search,LockKeyhole,ArrowRight} from 'lucide-react';
import {useApp,useData,Loading,Failure,Table,Modal,currencyValue} from './core';
import {Row} from './config';
import './payroll-payments.css';

const paymentMethods=[
 {value:'RAZORPAYX',label:'RazorpayX',detail:'Use your company’s RazorpayX payout account.',icon:Landmark},
 {value:'BANK_API',label:'Bank API',detail:'Use your company’s bank through a supported connector.',icon:ShieldCheck},
 {value:'BANK_FILE',label:'Bank file',detail:'Export a salary file to upload in your bank portal.',icon:FileDown},
 {value:'MANUAL',label:'Manual payment',detail:'Record completed Bank, UPI, Cash or Cheque payments.',icon:Wallet},
] as const;
type PaymentProvider=typeof paymentMethods[number]['value'];
const initialPaymentForm={provider:'' as PaymentProvider|'',bankName:'',accountLabel:'Company salary account',mode:'NEFT',enabled:false};
const emptyPaymentCredentials={keyId:'',keySecret:'',sourceAccount:'',corporateId:''};
function PaymentStatus({value}:{value:string}){
 const status=String(value).toUpperCase(),labels:Record<string,string>={PROCESSED:'Paid',PAID:'Paid',NOT_STARTED:'Not started',NO_PAYMENT_DUE:'No payment due',INITIATING:'Submitting',UNKNOWN:'Needs review',DISPATCHED:'Submitted',NEEDS_ATTENTION:'Needs attention'};
 const tone=['PAID','PROCESSED'].includes(status)?'success':['FAILED','REVERSED','REJECTED','BLOCKED','UNKNOWN','NEEDS_ATTENTION'].includes(status)?'danger':['NOT_STARTED','NO_PAYMENT_DUE','CANCELLED'].includes(status)?'neutral':'pending';
 return <span className={`payment-status ${tone}`}><i aria-hidden="true"/>{labels[status]??status.toLowerCase().replaceAll('_',' ')}</span>;
}
export function CompanyPaymentSettings(){
 const {can,mutate}=useApp(),q=useData('payroll-payment-settings');
 const [busy,setBusy]=useState(false),[confirmed,setConfirmed]=useState(false),[form,setForm]=useState(initialPaymentForm),[credentials,setCredentials]=useState(emptyPaymentCredentials);
 const c=q.data?.connection,connectors:Row[]=q.data?.bankConnectors??[],secureStorageReady=Boolean(q.data?.secureStorageReady);
 useEffect(()=>{setForm(c?{provider:c.provider,bankName:c.bankName,accountLabel:c.accountLabel,mode:c.mode,enabled:c.enabled}:initialPaymentForm);setConfirmed(false);setCredentials(emptyPaymentCredentials)},[c?.revision]);
 if(q.isLoading)return <Loading/>;if(q.error)return <Failure error={q.error} retry={()=>void q.refetch()}/>;
 const editable=can('company','EDIT')&&can('payroll','APPROVE');
 const api=form.provider==='RAZORPAYX'||form.provider==='BANK_API';
 const bankApi=form.provider==='BANK_API';
 const connectorReady=!bankApi||connectors.some(b=>b.code===form.bankName);
 const savedCredentials=!!c?.hasCredentials&&c.provider===form.provider&&c.bankName===form.bankName;
 const credentialKeys:(keyof typeof credentials)[]=bankApi?['keyId','keySecret','sourceAccount','corporateId']:['keyId','keySecret','sourceAccount'];
 const hasInput=credentialKeys.some(key=>credentials[key].trim());
 const completeInput=credentialKeys.every(key=>credentials[key].trim());
 const settingsEligible=secureStorageReady&&connectorReady;
 const canEnable=settingsEligible&&(hasInput?completeInput:savedCredentials);
 const valid=!!form.provider&&!!form.accountLabel.trim()&&(!api||(!hasInput||(settingsEligible&&completeInput)))&&(!form.enabled||canEnable);
 const savedMethod=paymentMethods.find(m=>m.value===c?.provider);
 function edit(patch:Partial<typeof form>){setForm(old=>({...old,...patch}));setConfirmed(false)}
 function selectProvider(provider:PaymentProvider){
  if(form.provider===provider)return;
  edit({provider,bankName:c?.provider===provider?c.bankName:'',enabled:false});
  setCredentials(emptyPaymentCredentials);
 }
 function updateCredential(key:keyof typeof credentials,value:string){setCredentials(old=>({...old,[key]:value}));edit({enabled:false})}
 async function save(e:React.FormEvent){
  e.preventDefault();if(!editable||busy||!valid||!confirmed)return;
  setBusy(true);try{
   await mutate('payroll-payment-settings','PUT',{...form,enabled:api&&form.enabled,expectedRevision:c?.revision??0,confirm:true,...(api&&hasInput?{credentials}:{})});
   setCredentials(emptyPaymentCredentials);setConfirmed(false);await q.refetch();
  }catch{}finally{setBusy(false)}
 }
 const credentialLabels={keyId:'API key ID',keySecret:'API secret',sourceAccount:bankApi?'Source account identifier':'RazorpayX account identifier',corporateId:'Bank corporate ID'};
 const methodCard=(m:typeof paymentMethods[number])=><button type="button" key={m.value} aria-pressed={form.provider===m.value} className={`payment-method ${form.provider===m.value?'selected':''}`} onClick={()=>selectProvider(m.value)}><m.icon size={20}/><strong>{m.label}</strong><small>{m.detail}</small>{form.provider===m.value&&<CheckCircle2 size={16} className="payment-method-check" aria-hidden="true"/>}</button>;
 return <section className="panel company-payments payment-settings-shell">
  <header className="payment-header"><div className="payment-header-icon"><Landmark size={24}/></div><div><span className="payment-eyebrow">BANKING & PAYOUTS</span><h2>Company payment settings</h2></div><span className="payment-security"><LockKeyhole size={14}/>Company-only access</span></header>
  <div className="payment-summary">
   <div><span className="payment-summary-icon"><Wallet size={19}/></span><span>Saved method<strong>{savedMethod?.label??'Not configured'}</strong><small>{c?.accountHint||c?.accountLabel||'Choose how your company pays salaries'}</small></span></div>
   <div><span className="payment-summary-icon"><ShieldCheck size={19}/></span><span>Live API setting<strong className={c?.enabled?'payment-text-success':''}>{c?.enabled?'Enabled':'Off'}</strong><small>{c?.hasCredentials?'Credentials saved · account not verified here':'No API credentials saved here'}</small></span></div>
   <div><span className="payment-summary-icon"><CalendarClock size={19}/></span><span>Company timezone<strong>{q.data?.timezone}</strong><small>Used for salary schedules</small></span></div>
  </div>
  <div className="payment-settings-layout">
   <form onSubmit={save}>
    {!editable&&<div className="payment-notice"><LockKeyhole size={18}/><p>You can view the saved settings. Company edit and payroll approval permissions are required to change them.</p></div>}
    <fieldset disabled={!editable||busy} className="payment-settings-fields">
     <section className="payment-form-section">
      <div className="payment-section-heading"><span>01</span><div><h3>Choose a payment method</h3><p>Choose one method for this company. Nothing is connected by selecting it.</p></div></div>
      <div className="payment-provider-group" role="group" aria-label="Direct salary payouts"><h4>Direct salary payouts</h4><div className="payment-methods">{paymentMethods.slice(0,2).map(methodCard)}</div></div>
      <div className="payment-provider-group" role="group" aria-label="Pay outside payroll"><h4>Pay outside payroll</h4><div className="payment-methods">{paymentMethods.slice(2).map(methodCard)}</div></div>
     </section>
     {form.provider&&<>
      <section className="payment-form-section">
       <div className="payment-section-heading"><span>02</span><div><h3>Salary account details</h3></div></div>
       <div className="payment-form-grid">
        <label className="field"><span>Account label</span><input required maxLength={120} value={form.accountLabel} onChange={e=>edit({accountLabel:e.target.value})}/></label>
        {bankApi?<label className="field"><span>Bank connector</span><select value={form.bankName} disabled={!connectors.length} onChange={e=>{edit({bankName:e.target.value,enabled:false});setCredentials(emptyPaymentCredentials)}}><option value="">{connectors.length?'Select installed bank connector':'No bank connector installed'}</option>{connectors.map(b=><option key={b.code} value={b.code}>{b.label}</option>)}{form.bankName&&!connectorReady&&<option value={form.bankName}>{form.bankName} · not installed</option>}</select></label>:!api&&<label className="field"><span>Bank name (optional)</span><input maxLength={120} value={form.bankName} onChange={e=>edit({bankName:e.target.value})}/></label>}
        {form.provider!=='MANUAL'&&<label className="field"><span>Default transfer mode</span><select value={form.mode} onChange={e=>edit({mode:e.target.value})}>{['NEFT','IMPS','RTGS'].map(m=><option key={m}>{m}</option>)}</select></label>}
       </div>
      </section>
      {api&&<section className="payment-form-section">
       <div className="payment-section-heading"><span>03</span><div><h3>{bankApi?'Bank API setup':'RazorpayX setup'}</h3><p>Save setup with live payments off until your company is ready.</p></div></div>
       <div className="payment-form-grid">
        {bankApi&&!connectorReady&&<p className="payment-span notice">{connectors.length?'Select an installed bank connector to enter credentials.':'No bank connector is installed. You can save Bank API as your preferred method with live payments off. Ask your software administrator to install your bank’s connector.'}</p>}
        {!secureStorageReady&&<p className="payment-span notice">Contact your software administrator to set up secure credential storage before entering API keys.</p>}
        {settingsEligible&&<>
         <p className="payment-span form-help">{savedCredentials?'Leave all credential fields blank to keep the saved credentials. Enter all fields to replace them.':'Enter credentials issued for your company’s own payout account. You can also save the method without credentials.'}</p>
         {credentialKeys.map(key=><label className="field" key={key}><span>{credentialLabels[key]}</span>{key==='keySecret'?<PasswordField autoComplete="new-password" maxLength={1000} value={credentials[key]} onChange={e=>updateCredential(key,e.target.value)}/>:<input autoComplete="off" maxLength={{keyId:200,sourceAccount:50,corporateId:120}[key]} value={credentials[key]} onChange={e=>updateCredential(key,e.target.value)}/>}</label>)}
         {hasInput&&!completeInput&&<p className="payment-span form-help">Complete all credential fields or clear them to save without replacing credentials.</p>}
        </>}
        <label className="terms-check payment-span"><input type="checkbox" disabled={!canEnable&&!form.enabled} checked={form.enabled} onChange={e=>edit({enabled:e.target.checked})}/><span>Enable live salary payouts. Each bank payout still requires payroll approval.</span></label>
       </div>
      </section>}
      <footer className="payment-save">
       {c&&c.provider!==form.provider&&<p className="payment-provider-switch form-help">Saving a different method replaces your active payment setup. Previous payout records stay in reconciliation.</p>}
       <label className="terms-check payment-span"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/><span>I am authorized to change this company’s payment settings.</span></label>
       <div className="payment-save-actions"><span><ShieldCheck size={16}/>Saving does not send salaries</span><button className="btn primary" disabled={!valid||!confirmed||busy}>{busy?'Saving…':'Save company payment settings'}<ArrowRight size={16}/></button></div>
      </footer>
     </>}
    </fieldset>
   </form>
   <aside className="payment-guide"><div className="payment-guide-icon"><ShieldCheck size={24}/></div><h3>Before the first payout</h3><ol><li><strong>Set up a company account</strong><span>Use RazorpayX or a supported bank API, not an employee account.</span></li><li><strong>Check employee bank details</strong><span>Verify the account holder, account number and IFSC.</span></li><li><strong>Review and approve payroll</strong><span>Review the amounts and accounts before submitting payments.</span></li></ol><a className="btn secondary" href="/payroll">Open payroll<ArrowRight size={16}/></a></aside>
  </div>
 </section>;
}

export function PayrollPaymentCenter({run,onChanged}:{run:Row;onChanged:()=>void}){
 const {can,mutate,currency}=useApp(),q=useData(`payroll/${run.id}/payment-overview`,true,10000),[search,setSearch]=useState(''),[statusFilter,setStatusFilter]=useState('ALL'),[manual,setManual]=useState<Row|null>(null),[planning,setPlanning]=useState(false),[busy,setBusy]=useState(false),[confirmed,setConfirmed]=useState(false),[date,setDate]=useState(''),[time,setTime]=useState('10:00'),[mode,setMode]=useState('NEFT'),[manualMode,setManualMode]=useState('BANK_TRANSFER'),[manualError,setManualError]=useState(''),[reference,setReference]=useState(''),[paidDate,setPaidDate]=useState(()=>new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10)),[note,setNote]=useState('');
 if(q.isLoading)return <Loading/>;if(q.error)return <Failure error={q.error}/>;
 const rows:Row[]=q.data?.items??[],schedules:Row[]=q.data?.schedules??[],active=schedules.find(s=>['SCHEDULED','RUNNING'].includes(s.status)),approved=can('payroll','APPROVE');
 const isPaid=(r:Row)=>['PAID','PROCESSED'].includes(String(r.paymentStatus).toUpperCase()),needsAttention=(r:Row)=>r.issues.length>0||['FAILED','REVERSED','UNKNOWN','REJECTED'].includes(String(r.paymentStatus).toUpperCase());
 const paid=rows.filter(isPaid).length,attention=rows.filter(needsAttention).length;
 const visibleRows=rows.filter(r=>`${r.employeeName} ${r.employeeCode} ${r.ifsc}`.toLowerCase().includes(search.toLowerCase())&&(statusFilter==='ALL'||(statusFilter==='UNPAID'?r.paymentStatus==='NOT_STARTED':statusFilter==='PAID'?isPaid(r):needsAttention(r))));
 async function submitSchedule(e:React.FormEvent){e.preventDefault();setBusy(true);try{await mutate(`payroll/${run.id}/payment-schedule`,'POST',{localDate:date,localTime:time,mode,confirm:true});setPlanning(false);setConfirmed(false);await q.refetch();onChanged()}catch{}finally{setBusy(false)}}
 async function submitManual(e:React.FormEvent){e.preventDefault();if(!manual)return;setBusy(true);setManualError('');try{await mutate(`payroll/${run.id}/manual-payment`,'POST',{employeeId:manual.employeeId,expectedNet:manual.net,mode:manualMode,reference,...(manual.payoutUpdatedAt?{expectedPayoutUpdatedAt:manual.payoutUpdatedAt}:{}),paidAt:new Date(paidDate+'T00:00:00').toISOString(),note,confirm:true});setManual(null);setConfirmed(false);await q.refetch();onChanged()}catch(error){setManualError(error instanceof Error?error.message:'Payment could not be recorded. Refresh and check its status before trying again.')}finally{setBusy(false)}}
 return <section className="panel payroll-payment-center">
 <header className="payment-header"><div className="payment-header-icon"><CalendarClock size={24}/></div><div><span className="payment-eyebrow">SALARY DISBURSEMENT</span><h3>Salary payment controls</h3></div><a className="btn secondary small" href="/payroll?tab=payments"><Landmark size={15}/>Payment settings</a></header>
 <div className="payment-center-body"><div className="payment-metrics"><div><Wallet size={20}/><span>Unclaimed salary<strong>{currencyValue(Number(q.data?.remainingNet??0),currency)}</strong></span></div><div><CheckCircle2 size={20}/><span>Employees paid<strong>{paid}<small> / {rows.length}</small></strong></span></div><div><AlertCircle size={20}/><span>Needs attention<strong>{attention}<small> employee{attention===1?'':'s'}</small></strong></span></div></div>
 <div className={`payment-readiness ${q.data?.ready?'ready':''}`}><div>{q.data?.ready?<CheckCircle2 size={21}/>:<AlertCircle size={21}/>}<div><strong>{active?'Salary schedule active':q.data?.ready?'Ready to schedule salary':'Complete setup before automatic payment'}</strong><p>{active?'An approved schedule is active. Manual payments are paused until it finishes or is cancelled.':q.data?.ready?'Review the employee accounts below, then approve a payment date and time.':q.data?.issues?.join(' · ')}</p></div></div>{!q.data?.ready&&!active&&<a href="/payroll?tab=payments">Review payment setup<ArrowRight size={15}/></a>}</div>
 <div className="payment-toolbar">{approved&&<button className="btn primary" disabled={!q.data?.ready||!!active} onClick={()=>{setPlanning(true);setConfirmed(false)}}><CalendarClock size={16}/>Schedule automatic salary</button>}<a className="btn secondary" href={`/api/reports/bank-payout?runId=${run.id}`}><FileDown size={16}/>Download unpaid bank advice</a></div>
 <p className="payment-timing-note"><CalendarClock size={15}/><span>Schedules use {q.data?.timezone}. Transfer starts around the approved time; actual credit depends on your bank. Missed schedules need fresh approval.</span></p>
 {schedules.length>0&&<div className="payment-schedules"><h4>Salary schedules</h4><Table columns={['scheduledAt','timezone','mode','status','error']} rows={schedules} cell={(r,k)=>k==='scheduledAt'?new Date(r.scheduledAt).toLocaleString('en-IN',{timeZone:r.timezone}):k==='status'?<PaymentStatus value={r.status}/>:undefined} actions={r=>r.status==='SCHEDULED'&&approved?<button className="btn secondary small" disabled={busy} onClick={async()=>{setBusy(true);try{await mutate(`payroll/${run.id}/payment-schedule`,'DELETE');await q.refetch();onChanged()}catch{}finally{setBusy(false)}}}>Cancel schedule</button>:null}/></div>}
 <div className="payment-table-heading"><div><h4>Employee payment details</h4><p>{visibleRows.length} of {rows.length} employees · account numbers are masked</p></div><div className="payment-filters"><label className="payment-search"><Search size={16}/><input aria-label="Search salary payments" placeholder="Search name, code or IFSC" value={search} onChange={e=>setSearch(e.target.value)}/></label><select aria-label="Filter salary payments" value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="ALL">All payments</option><option value="UNPAID">Not started</option><option value="PAID">Paid</option><option value="ATTENTION">Needs attention</option></select></div></div>
 <Table columns={['employeeName','employeeCode','net','accountHint','ifsc','paymentStatus','issues']} rows={visibleRows.map(r=>({...r,id:r.employeeId}))} cell={(r,k)=>k==='net'?currencyValue(r.net,currency):k==='paymentStatus'?<PaymentStatus value={r.paymentStatus}/>:k==='issues'?r.issues.join('; ')||'—':undefined} actions={r=>approved&&r.net>0&&(r.paymentStatus==='NOT_STARTED'||r.canRecordReplacement)?<button className="btn secondary small" disabled={!!active} onClick={()=>{setManual(r);setManualMode('BANK_TRANSFER');setManualError('');setReference('');setNote('');setConfirmed(false)}}>{r.canRecordReplacement?'Record replacement paid':'Record manual payment'}</button>:null}/>
 {visibleRows.length===0&&<div className="payment-empty"><Search size={24}/><strong>{rows.length?'No matching salary payments':'No employees in this payroll'}</strong><p>{rows.length?'Try another name or payment status.':'Add employees and prepare payroll to see payments here.'}</p>{rows.length>0&&<button className="btn secondary small" onClick={()=>{setSearch('');setStatusFilter('ALL')}}>Clear filters</button>}</div>}</div>
 {planning&&<Modal title="Approve automatic salary payment" onClose={()=>{if(!busy)setPlanning(false)}}><form className="modal-body company-payments" onSubmit={submitSchedule}><p>Selected payroll: <strong>{run.month}</strong> · {currencyValue(Number(q.data?.remainingNet??0),currency)}. Timezone: <strong>{q.data?.timezone}</strong>.</p><div className="payment-form-grid"><label className="field"><span>Payment date</span><input required type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label className="field"><span>Payment time ({q.data?.timezone})</span><input required type="time" value={time} onChange={e=>setTime(e.target.value)}/></label><label className="field"><span>Transfer mode</span><select aria-label="Transfer mode" value={mode} onChange={e=>setMode(e.target.value)}>{['NEFT','IMPS','RTGS'].map(m=><option key={m}>{m}</option>)}</select></label></div><p className="form-help">This approval authorizes automatic transfer of all remaining unclaimed salaries in this finalized run. Changed bank details or payment setup block the schedule. Submitted, failed or unknown transfers are never automatically sent again.</p><label className="terms-check"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/><span>I verified the salaries, employee accounts and available bank balance and authorize payment at this time.</span></label><button className="btn primary" disabled={!confirmed||busy}>{busy?'Scheduling…':'Approve salary schedule'}</button></form></Modal>}
 {manual&&<Modal title="Record salary paid outside software" onClose={()=>{if(!busy)setManual(null)}}><form className="modal-body company-payments" onSubmit={submitManual}><p><strong>{manual.employeeName} · {manual.employeeCode}</strong></p><p>Full Net Salary: <strong>{currencyValue(manual.net,currency)}</strong></p><p className="form-help">Record Only After The Payment Succeeds. This Does Not Send Money.</p><label className="field"><span>Payment method</span><select aria-label="Payment method" value={manualMode} onChange={e=>setManualMode(e.target.value)}><option value="BANK_TRANSFER">Bank Transfer</option>{currency==='INR'&&<option value="UPI">UPI (PhonePe / GPay)</option>}<option value="CASH">Cash</option><option value="CHEQUE">Cleared Cheque</option></select></label><label className="field"><span>Actual payment date (your device timezone)</span><input required type="date" value={paidDate} onChange={e=>setPaidDate(e.target.value)}/></label><label className="field"><span>{manualMode==='UPI'?'UPI Reference / UTR':manualMode==='BANK_TRANSFER'?'Bank Reference / UTR':manualMode==='CHEQUE'?'Cleared Cheque Reference':'Signed Receipt Reference'}</span><input required minLength={3} maxLength={120} value={reference} onChange={e=>setReference(e.target.value)}/></label><label className="field"><span>Payment Note</span><textarea maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></label><label className="terms-check"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/><span>I Confirm The Full Salary Was Paid And The Reference Is Correct.</span></label>{manualError&&<p className="form-error" role="alert">{manualError}</p>}<button className="btn primary" disabled={!confirmed||busy}>{busy?'Recording…':'Record Confirmed Salary Payment'}</button></form></Modal>}
 </section>;
}
