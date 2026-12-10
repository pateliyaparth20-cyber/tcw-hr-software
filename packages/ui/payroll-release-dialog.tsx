'use client';

import {useRef,useState} from 'react';
import {AlertCircle,Download,LockKeyhole,Send} from 'lucide-react';
import {api,Badge,currencyValue,Failure,Loading,Modal,Table,useApp,useData} from './core';
import type {Row} from './config';
import './payroll-release.css';

const modes=['NEFT','IMPS','RTGS'] as const;
type Mode=typeof modes[number];

export function PayrollReleaseDialog({run,defaultMode,onClose,onChanged,onSettings}:{run:Row;defaultMode?:string;onClose:()=>void;onChanged:()=>void;onSettings?:()=>void}){
 const {session,can,currency}=useApp();
 const [mode,setMode]=useState<Mode>(()=>modes.find(item=>item===defaultMode)??'NEFT');
 const [approval,setApproval]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[outcome,setOutcome]=useState('');
 const pending=useRef(false);
 const q=useData(`payroll/${run.id}/payment-overview?mode=${mode}`,true,false);
 const data=q.data;
 const previewToken=String(data?.directFingerprint??'');
 const matchesMode=data?.mode===mode&&/^[a-f0-9]{64}$/.test(previewToken);
 const ready=matchesMode&&data?.ready===true&&Number(data?.remainingCount)>0;
 const scheduled=(data?.schedules??[]).some((row:Row)=>['SCHEDULED','RUNNING'].includes(row.status));
 const toPay:Row[]=(data?.items??[]).filter((row:Row)=>Number(row.net)>0&&row.paymentStatus==='NOT_STARTED');
 const eligible=!!ready&&!scheduled&&can('payroll','APPROVE');
 function close(){if(!pending.current)onClose()}
 async function release(){
  if(pending.current||q.isFetching||!eligible||approval!==previewToken)return;
  pending.current=true;setBusy(true);setError('');setOutcome('');setApproval('');
  try{
   const result=await api(`payroll/${run.id}/payout`,'POST',{confirm:true,mode,expectedFingerprint:previewToken},session.csrf);
   setOutcome(result?.unknown||result?.failed?
     'Some transfers need reconciliation. Check provider status before arranging an outside payment.':
     'The payout request finished submitting. Check payment status and UTR before treating any salary as credited.');
  }catch(failure){
   setError(failure instanceof Error?failure.message:'Submission could not be confirmed. Check provider status before trying again.');
  }finally{
   await q.refetch();onChanged();pending.current=false;setBusy(false);
  }
 }
 const period=new Date(String(run.month)+'-01T00:00:00').toLocaleDateString('en-IN',{month:'long',year:'numeric'});
 return <Modal title={`Review salary release · ${period}`} onClose={close} wide>
  <div className="modal-body payout-review payroll-release-dialog">
   <div className="notice"><LockKeyhole size={18}/><p>Review net amounts and masked destinations. Approval sends a real transfer request through your company’s bank connection. Submission does not mean salary has been credited.</p></div>
   <div className="payroll-release-summary">
    <label className="field"><span>Transfer mode</span><select aria-label="Transfer mode" value={mode} disabled={busy} onChange={event=>{setMode(event.target.value as Mode);setApproval('');setError('');setOutcome('')}}>{modes.map(option=><option key={option}>{option}</option>)}</select></label>
    <div><span>Unclaimed salaries</span><strong>{matchesMode?Number(data?.remainingCount??0):'—'}</strong></div>
    <div><span>Total net to submit</span><strong>{matchesMode?currencyValue(Number(data?.remainingNet??0),currency):'—'}</strong></div>
   </div>
   {q.isLoading?<Loading/>:q.error?<Failure error={q.error} retry={()=>void q.refetch()}/>:<>
    {!matchesMode&&<div className="notice" role="status"><AlertCircle size={18}/><p>A current payout preview is not available. Live release is disabled.</p></div>}
    {scheduled&&<div className="notice"><AlertCircle size={18}/><p>A salary schedule is active. Review it in Salary payment controls before approving an immediate payout.</p></div>}
    {!!data?.issues?.length&&<ul className="payroll-release-issues">{data.issues.map((issue:string)=><li key={issue}>{issue}</li>)}</ul>}
    {toPay.length>0&&<Table columns={['employeeName','employeeCode','net','accountHint','ifsc','issues']} rows={toPay.map(row=>({...row,id:row.employeeId}))}
     cell={(row,key)=>key==='net'?currencyValue(row.net,currency):key==='issues'?(row.issues?.join(' · ')||'—'):undefined}/>}
    {!toPay.length&&matchesMode&&<p className="form-help"><Badge value="CHECKED"/> No unclaimed salaries in this preview.</p>}
   </>}
   {error&&<p role="alert" className="notice">{error}</p>}
   {outcome&&<p role="status" className="notice">{outcome}</p>}
   <div className="payout-actions">
    {eligible&&<label className="terms-check payout-confirm"><input type="checkbox" checked={approval===previewToken} disabled={busy||q.isFetching} onChange={event=>setApproval(event.target.checked?previewToken:'')}/><span>I reviewed these salaries and destinations and authorize this bank batch.</span></label>}
    <div className="card-actions">
     {onSettings&&<button type="button" className="btn secondary" disabled={busy} onClick={onSettings}>Payment Settings</button>}
     {can('payroll','EXPORT')&&<a className="btn secondary" href={`/api/reports/bank-payout?runId=${run.id}`}><Download size={16}/>Bank payout CSV</a>}
     <button type="button" className="btn primary" disabled={!eligible||busy||q.isFetching||approval!==previewToken} onClick={()=>void release()}><Send size={16}/>{busy?'Submitting…':'Approve & submit bank payout'}</button>
    </div>
   </div>
  </div>
 </Modal>;
}
