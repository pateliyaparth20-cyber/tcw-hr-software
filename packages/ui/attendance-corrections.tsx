'use client';
import {CompactActionIcon} from './compact-action-icon';
import React,{useState} from 'react';
import {ArrowRight, CalendarDays, ClipboardCheck, Clock3, FileText, Hourglass, Info, Plus} from 'lucide-react';
import {Badge,Failure,Modal,useApp,useData} from './core';
import './attendance-corrections.css';

type Eligible={id:string;date:string;timezone:string};
type Correction={id:string;date:string;employeeName:string;punchType:'IN'|'OUT';punchTime:string;timezone:string;reason:string;status:string;reviewNote?:string|null;currentPayableUnits?:number|null;proposedPayableUnits?:number|null;canApprove:boolean;canReject:boolean;approvalRouting?:{source:string;status:string}|null};
const days=(n:number)=>new Intl.NumberFormat('en-IN',{maximumFractionDigits:2}).format(n/100);
const time=(r:Correction)=>new Intl.DateTimeFormat('en-IN',{timeZone:r.timezone,dateStyle:'medium',timeStyle:'short'}).format(new Date(r.punchTime));

export function AttendanceCorrections({month,readiness=false,onPending,onMonthChange,onViewAttendance}:{month:string;readiness?:boolean;onPending?:(count:number|undefined)=>void;onMonthChange?:(month:string)=>void;onViewAttendance?:()=>void}){
  const {mutate,session,can}=useApp();
  const selfService=!readiness&&session.user.role==='EMPLOYEE';
  const [page,setPage]=useState(1),[selected,setSelected]=useState(''),[punchType,setPunchType]=useState(''),[localTime,setLocalTime]=useState(''),[reason,setReason]=useState('');
  const [showRequest,setShowRequest]=useState(false),[review,setReview]=useState<{row:Correction;decision:'APPROVED'|'REJECTED'}|null>(null),[reviewNote,setReviewNote]=useState('');
  const [saving,setSaving]=useState(false),[error,setError]=useState('');
  const q=useData('attendance/corrections?month='+month+'&page='+page+(readiness?'&status=PENDING':''));
  const items:Correction[]=q.data?.items??[],eligible:Eligible[]=q.data?.eligible??[];
  const hasRequests=(q.data?.total??items.length)>0;
  const chosen=eligible.find(r=>r.id===selected);
  React.useEffect(()=>{onPending?.(q.data?.pendingCount);},[onPending,q.data?.pendingCount]);
  async function submit(e:React.FormEvent){
    e.preventDefault();
    if(!chosen||!punchType||saving)return;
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
  const monthLabel=new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-01T00:00:00Z'));
  const openRequest=()=>{setSelected(eligible[0].id);setLocalTime('');setPunchType('');setReason('');setError('');setShowRequest(true)};
  return <section className={'attendance-corrections'+(readiness?'':' corrections-workspace')+(selfService?' employee-corrections-workspace':'')} aria-label={readiness?'Payroll readiness':'Punch corrections'}>
    <header className={readiness?undefined:'correction-overview'}>
      <div className={readiness?undefined:'correction-heading'}>
        {!readiness&&<span className="correction-symbol"><Clock3 size={23} aria-hidden="true"/></span>}
        <div>{!readiness&&<span className="correction-eyebrow">{selfService?'MY ATTENDANCE':'ATTENDANCE REQUESTS'}</span>}
          <h2>{readiness?'Payroll readiness':selfService?'My punch corrections':'Missing punch corrections'}</h2>
          <p>{readiness?'Review pending corrections and their estimated effect on payable days before locking attendance.':selfService?'Request a missed check-in or check-out and track its status.':'Fix a missed check-in or check-out after a shift ends, or review requests assigned to you.'}</p>
        </div>
      </div>
      {!readiness&&<div className="correction-controls">
        {onMonthChange&&<label className="correction-period"><span><CalendarDays size={15} aria-hidden="true"/>Correction month</span><input type="month" value={month} onChange={e=>{if(/^[0-9]{4}-[0-9]{2}$/.test(e.target.value))onMonthChange(e.target.value)}}/></label>}
        {can('company','MANAGE')&&<a className="btn secondary" href="/settings#approval-workflows">Approval Rules</a>}
        {eligible.length>0&&<button className="btn primary correction-request-button" onClick={openRequest}><Plus size={17} aria-hidden="true"/>Request correction</button>}
      </div>}
    </header>
    {q.isLoading?<p className="correction-message" role="status">Loading correction requests…</p>:q.error?<Failure error={q.error} retry={()=>void q.refetch()}/>:<>
      {readiness?<p className="correction-count">{q.data?.pendingCount??0} pending {q.data?.pendingCount===1?'request':'requests'}</p>:<>
        {(!selfService||hasRequests)&&<div className="correction-stats" aria-label="Request summary">
          <div className="correction-stat"><span className="correction-stat-icon pending"><Hourglass size={18} aria-hidden="true"/></span><div><span>{selfService?'Awaiting review':'Pending review'}</span><strong>{q.data?.pendingCount??0}</strong></div></div>
          <div className="correction-stat"><span className="correction-stat-icon"><FileText size={18} aria-hidden="true"/></span><div><span>Total requests</span><strong>{q.data?.total??items.length}</strong></div></div>
        </div>}
        {selfService&&!eligible.length&&<aside className="employee-correction-help"><Info size={18} aria-hidden="true"/><div><strong>No shifts available for correction</strong><p>A request is available after a shift ends if there is one missing punch and the attendance is unlocked. If both punches are missing, contact HR.</p></div>{onViewAttendance&&<button type="button" className="btn secondary small" onClick={onViewAttendance} aria-label="View Daily Attendance" title="View Daily Attendance" data-compact-action=""><CompactActionIcon kind="eye"/></button>}</aside>}
        {(!selfService||hasRequests)&&<div className="correction-list-heading"><h3>{selfService?'My requests':'Correction requests'}</h3><span>{monthLabel}</span></div>}
      </>}
      {items.length===0?(readiness?<p>No corrections need review for this month.</p>:<div className="correction-empty"><span className="correction-empty-icon"><ClipboardCheck size={25} aria-hidden="true"/></span>{selfService&&!hasRequests?<h3>No requests for {monthLabel}</h3>:<h4>No correction requests</h4>}<p>{eligible.length>0?'A completed shift has a missing punch. Use Request correction to submit the missing time.':selfService?'Choose an earlier month to view requests you’ve already sent.':'There are no requests for this month. Select another month to see earlier requests.'}</p></div>):<div className="correction-table"><table role="table" aria-label="Correction requests">
        <thead role="rowgroup"><tr role="row"><th scope="col">{selfService?'Workday':'Employee / workday'}</th><th scope="col">Requested punch</th><th scope="col">Status</th>{!selfService&&<><th scope="col">Payable days</th><th scope="col">Review</th></>}</tr></thead>
        <tbody role="rowgroup">{items.map(row=><tr key={row.id} role="row"><td role="cell" data-label={selfService?'Workday':'Employee / workday'}>{selfService?<strong>{row.date.slice(0,10)}</strong>:<><strong>{row.employeeName}</strong><small>{row.date.slice(0,10)}</small></>}</td>
          <td role="cell" data-label="Requested punch"><strong>{row.punchType} · {time(row)}</strong><small>{row.timezone}</small><small>{row.reason}</small></td>
          <td role="cell" data-label="Status"><Badge value={row.status}/>{row.reviewNote&&<small>{row.reviewNote}</small>}</td>
          {!selfService&&<><td role="cell" data-label="Payable days">{row.proposedPayableUnits!=null&&row.currentPayableUnits!=null?<>{days(row.currentPayableUnits)} → {days(row.proposedPayableUnits)}<small>Estimated if approved</small></>:row.status==='PENDING'?'Needs manual review':'—'}</td>
          <td role="cell" data-label="Review"><div className="correction-actions">{row.canApprove&&<button className="btn primary" onClick={()=>{setReview({row,decision:'APPROVED'});setReviewNote('');setError('')}}>Approve</button>}{row.canReject&&<button className="btn secondary" onClick={()=>{setReview({row,decision:'REJECTED'});setReviewNote('');setError('')}}>Reject</button>}{!row.canApprove&&!row.canReject?(row.approvalRouting?.status==='PENDING'?(row.approvalRouting.source==='BACKUP'?'Waiting For Backup':row.approvalRouting.source==='HR_QUEUE'?'Waiting For HR':'Waiting For Approver'):'—'):null}</div></td></>}
        </tr>)}</tbody>
      </table></div>}
      {(page>1||page*(q.data?.pageSize??25)<(q.data?.total??0))&&<div className="correction-actions"><button className="btn secondary" disabled={page===1} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page}</span><button className="btn secondary" disabled={page*(q.data?.pageSize??25)>=(q.data?.total??0)} onClick={()=>setPage(p=>p+1)}>Next</button></div>}
    </>}
    {showRequest&&<Modal title="Request missing punch correction" onClose={close}><form className="correction-form" onSubmit={submit}>
      {error&&<p role="alert">{error}</p>}
      <label className="field">Attendance day<select value={selected} onChange={e=>{setSelected(e.target.value);setLocalTime('')}} required>{eligible.map(row=><option key={row.id} value={row.id}>{row.date}</option>)}</select></label>
      <label className="field">Missing punch<select aria-label="Missing punch" required value={punchType} onChange={e=>setPunchType(e.target.value)}><option value="">Select check-in or check-out</option><option value="OUT">Check-out (OUT)</option><option value="IN">Check-in (IN)</option></select></label>
      <label className="field">Actual date and time ({chosen?.timezone??'shift timezone'})<input type="datetime-local" value={localTime} onChange={e=>setLocalTime(e.target.value)} required/></label>
      <small>For an overnight shift, use the actual calendar date of your punch.</small>
      <label className="field">Reason<textarea value={reason} onChange={e=>setReason(e.target.value)} minLength={5} maxLength={1000} required/></label>
      <button className="btn primary" disabled={saving||!chosen||!punchType}>{saving?'Sending…':'Send request'}</button>
    </form></Modal>}
    {review&&<Modal title={review.decision==='APPROVED'?'Approve punch correction':'Reject punch correction'} onClose={close}><form className="correction-form" onSubmit={decide}>
      <p>{review.row.employeeName} · {review.row.punchType} · {time(review.row)} ({review.row.timezone})</p>
      {error&&<p role="alert">{error}</p>}
      <label className="field">{review.decision==='REJECTED'?'Reason for rejection':'Review note (optional)'}<textarea value={reviewNote} onChange={e=>setReviewNote(e.target.value)} minLength={3} maxLength={1000} required={review.decision==='REJECTED'}/></label>
      <button className="btn primary" disabled={saving}>{saving?'Saving…':review.decision==='APPROVED'?'Confirm approval':'Confirm rejection'}</button>
    </form></Modal>}
  </section>;
}
