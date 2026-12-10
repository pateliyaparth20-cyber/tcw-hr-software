'use client';
import React,{useState} from 'react';
import {Badge,Failure,Modal,useApp,useData} from './core';
import './attendance-corrections.css';

type Eligible={id:string;date:string;timezone:string};
type Correction={id:string;date:string;employeeName:string;punchType:'IN'|'OUT';punchTime:string;timezone:string;reason:string;status:string;reviewNote?:string|null;currentPayableUnits?:number|null;proposedPayableUnits?:number|null;canApprove:boolean;canReject:boolean};
const days=(n:number)=>new Intl.NumberFormat('en-IN',{maximumFractionDigits:2}).format(n/100);
const time=(r:Correction)=>new Intl.DateTimeFormat('en-IN',{timeZone:r.timezone,dateStyle:'medium',timeStyle:'short'}).format(new Date(r.punchTime));

export function AttendanceCorrections({month,readiness=false,onPending}:{month:string;readiness?:boolean;onPending?:(count:number|undefined)=>void}){
  const {mutate}=useApp();
  const [page,setPage]=useState(1),[selected,setSelected]=useState(''),[punchType,setPunchType]=useState('OUT'),[localTime,setLocalTime]=useState(''),[reason,setReason]=useState('');
  const [showRequest,setShowRequest]=useState(false),[review,setReview]=useState<{row:Correction;decision:'APPROVED'|'REJECTED'}|null>(null),[reviewNote,setReviewNote]=useState('');
  const [saving,setSaving]=useState(false),[error,setError]=useState('');
  const q=useData('attendance/corrections?month='+month+'&page='+page+(readiness?'&status=PENDING':''));
  const items:Correction[]=q.data?.items??[],eligible:Eligible[]=q.data?.eligible??[];
  const chosen=eligible.find(r=>r.id===selected);
  React.useEffect(()=>{onPending?.(q.data?.pendingCount);},[onPending,q.data?.pendingCount]);
  async function submit(e:React.FormEvent){
    e.preventDefault();
    if(!chosen||saving)return;
    setError('');setSaving(true);
    try{
      await mutate('attendance/corrections','POST',{attendanceId:chosen.id,punchType,localTime,reason});
      setShowRequest(false);setPage(1);
    }catch(e){setError(e instanceof Error?e.message:'Unable to request correction.');}
    finally{setSaving(false);}
  }
  async function decide(e:React.FormEvent){
    e.preventDefault();
    if(!review||saving)return;
    setError('');setSaving(true);
    try{
      await mutate('attendance/corrections/review','POST',{id:review.row.id,decision:review.decision,...(reviewNote.trim()?{note:reviewNote.trim()}:{})});
      setReview(null);setPage(1);
    }catch(e){setError(e instanceof Error?e.message:'Unable to review correction.');}
    finally{setSaving(false);}
  }
  const close=()=>{if(!saving){setShowRequest(false);setReview(null);setError('');}};
  return <section className="attendance-corrections" aria-label={readiness?'Payroll readiness':'Punch corrections'}>
    <header><div><h2>{readiness?'Payroll readiness':'Missing punch corrections'}</h2>
      <p>{readiness?'Review pending corrections and their estimated effect on payable days before locking attendance.':'Request one missing IN or OUT after the shift ends, or review requests assigned to you.'}</p>
    </div>{!readiness&&eligible.length>0&&<button className="btn primary" onClick={()=>{setSelected(eligible[0].id);setLocalTime('');setPunchType('OUT');setReason('');setError('');setShowRequest(true)}}>Request correction</button>}</header>
    {q.isLoading?<p role="status">Loading correction requests…</p>:q.error?<Failure error={q.error} retry={()=>void q.refetch()}/>:<>
      <p className="correction-count">{q.data?.pendingCount??0} pending {q.data?.pendingCount===1?'request':'requests'}</p>
      {items.length===0?<p>{readiness?'No corrections need review for this month.':'No corrections on this page. If a completed shift has one missing punch, you can request a correction here.'}</p>:<div className="correction-table"><table>
        <thead><tr><th scope="col">Employee / workday</th><th scope="col">Requested punch</th><th scope="col">Status</th><th scope="col">Payable days</th><th scope="col">Review</th></tr></thead>
        <tbody>{items.map(row=><tr key={row.id}><td><strong>{row.employeeName}</strong><small>{row.date.slice(0,10)}</small></td>
          <td><strong>{row.punchType} · {time(row)}</strong><small>{row.timezone}</small><small>{row.reason}</small></td>
          <td><Badge value={row.status}/>{row.reviewNote&&<small>{row.reviewNote}</small>}</td>
          <td>{row.proposedPayableUnits!=null&&row.currentPayableUnits!=null?<>{days(row.currentPayableUnits)} → {days(row.proposedPayableUnits)}<small>Estimated if approved</small></>:row.status==='PENDING'?'Needs manual review':'—'}</td>
          <td><div className="correction-actions">{row.canApprove&&<button className="btn primary" onClick={()=>{setReview({row,decision:'APPROVED'});setReviewNote('');setError('')}}>Approve</button>}{row.canReject&&<button className="btn secondary" onClick={()=>{setReview({row,decision:'REJECTED'});setReviewNote('');setError('')}}>Reject</button>}{!row.canApprove&&!row.canReject?'—':null}</div></td>
        </tr>)}</tbody>
      </table></div>}
      {(page>1||page*(q.data?.pageSize??25)<(q.data?.total??0))&&<div className="correction-actions"><button className="btn secondary" disabled={page===1} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page}</span><button className="btn secondary" disabled={page*(q.data?.pageSize??25)>=(q.data?.total??0)} onClick={()=>setPage(p=>p+1)}>Next</button></div>}
    </>}
    {showRequest&&<Modal title="Request missing punch correction" onClose={close}><form className="correction-form" onSubmit={submit}>
      {error&&<p role="alert">{error}</p>}
      <label className="field">Attendance day<select value={selected} onChange={e=>{setSelected(e.target.value);setLocalTime('')}} required>{eligible.map(row=><option key={row.id} value={row.id}>{row.date}</option>)}</select></label>
      <label className="field">Missing punch<select value={punchType} onChange={e=>setPunchType(e.target.value)}><option value="OUT">Check-out (OUT)</option><option value="IN">Check-in (IN)</option></select></label>
      <label className="field">Actual date and time ({chosen?.timezone??'shift timezone'})<input type="datetime-local" value={localTime} onChange={e=>setLocalTime(e.target.value)} required/></label>
      <small>For an overnight shift, use the actual calendar date of your punch.</small>
      <label className="field">Reason<textarea value={reason} onChange={e=>setReason(e.target.value)} minLength={5} maxLength={1000} required/></label>
      <button className="btn primary" disabled={saving||!chosen}>{saving?'Sending…':'Send request'}</button>
    </form></Modal>}
    {review&&<Modal title={review.decision==='APPROVED'?'Approve punch correction':'Reject punch correction'} onClose={close}><form className="correction-form" onSubmit={decide}>
      <p>{review.row.employeeName} · {review.row.punchType} · {time(review.row)} ({review.row.timezone})</p>
      {error&&<p role="alert">{error}</p>}
      <label className="field">{review.decision==='REJECTED'?'Reason for rejection':'Review note (optional)'}<textarea value={reviewNote} onChange={e=>setReviewNote(e.target.value)} minLength={3} maxLength={1000} required={review.decision==='REJECTED'}/></label>
      <button className="btn primary" disabled={saving}>{saving?'Saving…':review.decision==='APPROVED'?'Confirm approval':'Confirm rejection'}</button>
    </form></Modal>}
  </section>;
}
