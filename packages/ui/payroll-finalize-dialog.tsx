'use client';

import {useRef,useState} from 'react';
import {LockKeyhole,Mail} from 'lucide-react';
import {currencyValue,Modal,useApp,useData} from './core';
import type {Row} from './config';

export function PayrollFinalizeDialog({run,onClose,onConfirm}:{run:Row;onClose:()=>void;onConfirm:(emailPayslips:boolean)=>Promise<void>}){
 const {currency}=useApp();
 const q=useData(`payroll/${run.id}/payslip-email-readiness`,true,false);
 const preview=q.data?.runId===run.id&&q.data?.month===run.month&&typeof q.data?.ready==='number'?q.data:null;
 const enabled=preview?.deliveryEnabled===true&&Number(preview.ready)>0;
 const pending=useRef(false);
 const [email,setEmail]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 function close(){if(!pending.current)onClose()}
 async function finalize(){
  if(pending.current)return;
  pending.current=true;setBusy(true);setError('');
  try{await onConfirm(email)}
  catch(err){setError(err instanceof Error?err.message:'Payroll could not be finalized.')}
  finally{pending.current=false;setBusy(false)}
 }
 return <Modal title="Finalize payroll?" onClose={close} className="payroll-confirm-dialog">
  <div className="modal-body">
   <div className="notice"><LockKeyhole size={18}/><p>Finalizing locks the payroll and publishes employee payslips. It does not send salaries to the bank.</p></div>
   <p><strong>{run.items?.length??0} employees · {currencyValue(Number(run.totalNet??0),currency)} net payroll</strong></p>
   <section className="payroll-delivery-body" aria-label="Payslip email readiness">
    <h3><Mail size={17} aria-hidden="true"/> Payslip email</h3>
    {q.isLoading?<p role="status">Checking eligible employee accounts…</p>:preview?<>
     <div className="payroll-delivery-counts"><span>{preview.ready} verified emails</span><span>{preview.missingVerifiedEmail} need email verification</span><span>{Number(preview.noActiveEmployeeAccount)+Number(preview.ambiguousEmployeeAccounts)} need an employee account review</span></div>
     {enabled?<label className="terms-check"><input type="checkbox" checked={email} disabled={busy||q.isFetching} onChange={event=>setEmail(event.target.checked)}/><span>Email the eligible employees a secure link to their payslip.</span></label>:<p className="form-help">{preview.deliveryEnabled?'No employee accounts are eligible for email delivery.':'Email delivery is not enabled for this company. Payslips remain available in the Employee Portal.'}</p>}
    </>:<p className="form-help">Email readiness is unavailable. You can still finalize and publish payslips in the Employee Portal.</p>}
    {email&&!enabled&&<button type="button" className="btn secondary small" disabled={busy} onClick={()=>setEmail(false)}>Continue Without Email</button>}
   </section>
   {error&&<p role="alert" className="form-error">{error}</p>}
   <div className="form-footer"><button type="button" className="btn secondary" disabled={busy} onClick={close}>Cancel</button><button type="button" className="btn primary" disabled={busy||(q.isFetching||!enabled)&&email} onClick={()=>void finalize()}>{busy?'Finalizing…':'Confirm'}</button></div>
  </div>
 </Modal>;
}
