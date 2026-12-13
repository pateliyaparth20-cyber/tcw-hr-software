'use client';

import {useRef,useState} from 'react';
import {Mail} from 'lucide-react';
import {api,Modal,useApp,useData} from './core';
import {PayrollTestEmail} from './payroll-test-email';

const path='payroll/payslip-email-settings';
type Setting={enabled:boolean;revision:string|null;serviceReady:boolean};

export function CompanyPayslipEmailSetting(){
 const {can,session}=useApp();
 const allowed=can('company','EDIT')&&can('payroll','APPROVE')&&!session.proxy;
 const q=useData(path,allowed,false);
 const [confirm,setConfirm]=useState<Setting|null>(null),[error,setError]=useState(''),[saved,setSaved]=useState(''),[busy,setBusy]=useState(false);
 const pending=useRef(false);
 if(!allowed)return null;
 const data=q.data as Setting|undefined;
 const close=()=>{if(!pending.current){setConfirm(null);setError('')}};
 async function save(){
  if(!confirm||pending.current)return;
  pending.current=true;setBusy(true);setError('');
  try{
   const after=await api(path,'PATCH',{enabled:!confirm.enabled,confirm:true,expectedRevision:confirm.revision},session.csrf) as Setting;
   setConfirm(null);setSaved(after.enabled?'Payslip Email Turned On':'Payslip Email Turned Off');
   await q.refetch();
  }catch(e){setError(e instanceof Error?e.message:'Unable To Save Payslip Email Settings.')}
  finally{setBusy(false);pending.current=false}
 }
 return <section className="panel wf-panel" aria-labelledby="company-payslip-email-title">
   <div className="wf-heading">
    <div><h2 id="company-payslip-email-title"><Mail size={18} aria-hidden="true"/> Payslip Email</h2>
     <p>Allow secure payslip links by email for this company. Each new payroll still needs a separate opt-in during finalization.</p></div>
    {data&&!q.isError&&<button type="button" className="btn secondary" disabled={busy||q.isFetching||(!data.enabled&&!data.serviceReady)} onClick={()=>{setSaved('');setError('');setConfirm(data)}}>{data.enabled?'Turn Off':'Turn On'}</button>}
   </div>
   {q.isLoading?<p role="status">Checking Payslip Email Settings…</p>:q.isError?<p role="alert">Unable To Load Payslip Email Settings. <button className="btn secondary small" type="button" onClick={()=>void q.refetch()}>Try Again</button></p>:data&&<p><strong>{data.enabled?'On':'Off'}</strong>{!data.serviceReady?' · Email Service Unavailable':''}</p>}
   {saved&&<p role="status">{saved}</p>}
   {data&&!q.isError&&<PayrollTestEmail/>}
   {confirm&&<Modal title={confirm.enabled?'Turn Off Payslip Email?':'Turn On Payslip Email?'} onClose={close}>
     <div className="modal-body"><p>{confirm.enabled?'Emails not yet sent under this setting will not resume if you turn it on again. Payslips stay available in the Employee Portal.':'This applies only to this company. Turning it on does not send emails or change old payroll. To email a new payroll, select Email Payslips when you finalize it.'}</p>{error&&<p className="form-error" role="alert">{error}</p>}</div>
     <div className="form-footer"><button type="button" className="btn secondary" onClick={close} disabled={busy}>Cancel</button><button type="button" className="btn primary" onClick={()=>void save()} disabled={busy}>{busy?'Saving…':confirm.enabled?'Turn Off':'Turn On'}</button></div>
   </Modal>}
 </section>;
}
