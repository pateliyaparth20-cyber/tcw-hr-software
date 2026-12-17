'use client';
import {CompactActionIcon} from './compact-action-icon';

import {useState,type FormEvent} from 'react';
import {ArrowUpRight,Download,Plus} from 'lucide-react';
import {api,getLocalSessionToken,useApp,useData} from './core';
import './payroll-statutory-filing.css';

const authorities={
 pf:{label:'EPFO · Provident Fund',href:'https://unifiedportal-emp.epfindia.gov.in/epfo/',guide:'Verify the establishment, member UANs, wage bases and contribution split. Use the employer portal for ECR and payment.'},
 esi:{label:'ESIC · State Insurance',href:'https://www.esic.gov.in/',guide:'Verify the employer code, insured employee IDs and contributory wages. File monthly contributions and generate the challan in the official employer portal.'},
 pt:{label:'Professional Tax',href:'https://commercialtax.gujarat.gov.in/vatwebsite/form/formMain.jsp?viewPageNo=6',guide:'Confirm the work state and designated authority for each registration. The forms link is for Gujarat only; it does not apply to other states.'},
 tds:{label:'Income Tax · Salary TDS',href:'https://www.incometax.gov.in/iec/foportal/newformpage/forms/form138',guide:'Check the applicable tax period and TAN. Use the official utility for the quarterly salary TDS statement and e-Pay Tax for the deposit. This workbook is monthly support only, not Form 138 or Form 24Q.'},
} as const;
type Authority=keyof typeof authorities;
type Entry={id:string;authority:Authority;scopeLabel:string;revision:number;recordedAt:string;filingReference:string|null;paymentReference:string|null;priorFinalization:boolean};
type Tracker={month:string;finalizedAt:string;entries:Entry[];history:Entry[]};

export function PayrollStatutoryFiling({runId}:{runId:string}){
 const {can,session}=useApp();
 const [open,setOpen]=useState(false);
 const [authority,setAuthority]=useState<Authority>('pf');
 const [entry,setEntry]=useState<Entry|'new'|null>(null);
 const [downloading,setDownloading]=useState(false);
 const [downloadError,setDownloadError]=useState('');
 const path='payroll/'+runId+'/statutory-filing';
 const q=useData(path,open&&!session.proxy,false);
 if(session.proxy)return null;
 const tracker=q.data as Tracker|undefined;
 const card=authorities[authority];
 const entries=(tracker?.entries??[]).filter(row=>row.authority===authority);
 const canEdit=can('payroll','APPROVE');
 async function download(){
  setDownloading(true);setDownloadError('');
  try{
   const token=getLocalSessionToken();
   const res=await fetch('/api/payroll/'+runId+'/statutory-review-export?authority='+authority,{credentials:'include',cache:'no-store',headers:token?{'X-TCW-Local-Session':token}:{}});
   if(!res.ok||!res.headers.get('Content-Type')?.includes('spreadsheetml'))throw new Error('Unable To Download The Review Workbook. Refresh And Try Again.');
   const blobUrl=URL.createObjectURL(await res.blob());
   const link=document.createElement('a');
   link.href=blobUrl;link.download='statutory-review-only-'+authority+'-'+tracker?.month+'.xlsx';
   document.body.appendChild(link);link.click();link.remove();
   window.setTimeout(()=>URL.revokeObjectURL(blobUrl),1000);
  }catch(error){setDownloadError(error instanceof Error?error.message:'Unable To Download The Review Workbook.');}
  finally{setDownloading(false);}
 }
 return <details className="wf-statutory-tracker" onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>Statutory Review Exports &amp; Filing Tracker</summary>
  <div className="wf-statutory-content">
   <p className="form-help">Download a review-only workbook, then record external filing and payment references. Nothing is submitted, paid, or verified with the government by TCW.</p>
   <div className="wf-statutory-toolbar">
    <label className="field"><span>Authority</span><select value={authority} disabled={downloading} onChange={e=>{setAuthority(e.target.value as Authority);setEntry(null);setDownloadError('');}}>{Object.entries(authorities).map(([key,value])=><option key={key} value={key}>{value.label}</option>)}</select></label>
    <a href={card.href} className="btn secondary" target="_blank" rel="noopener noreferrer">{authority==='pt'?'Gujarat PT Forms':'Official Guidance'} <ArrowUpRight size={15}/></a>
    {can('payroll','EXPORT')&&<button className="btn secondary" type="button" disabled={!tracker||q.isError||downloading} onClick={download} aria-label="Download Review XLSX" title="Download Review XLSX" data-compact-action="" aria-busy={downloading}><CompactActionIcon kind={downloading?'busy':'xlsx'}/></button>}
   </div>
   <p>{card.guide}</p>
   <p className="form-help">The workbook matches saved payroll labels, not assessed liabilities. Amounts are in minor units (paise for INR); a blank does not mean zero. Government IDs and filing wage bases are not included.</p>
   {downloadError&&<p className="form-error" role="alert">{downloadError}</p>}
   {q.isLoading&&<p role="status">Loading Filing References…</p>}
   {q.isError&&<p className="form-error" role="alert">{q.error instanceof Error?q.error.message:'Unable To Load Filing References.'} <button className="btn secondary small" type="button" onClick={()=>void q.refetch()}>Try Again</button></p>}
   {tracker&&!q.isError&&<div className="wf-statutory-records">
    <div className="wf-statutory-toolbar wf-statutory-subtitle"><h4>Recorded References · {tracker.month}</h4>{canEdit&&<button className="btn secondary small" type="button" onClick={()=>setEntry('new')} disabled={entry==='new'} aria-label="Add Filing Record" title="Add Filing Record"><CompactActionIcon kind="add"/>Add</button>}</div>
    {!entries.length&&<p className="form-help">No references recorded for this authority.</p>}
    {entries.map(row=><div className="wf-statutory-record" key={row.id}>
      <div><strong>{row.scopeLabel}</strong>{row.priorFinalization&&<p className="form-help">Prior Finalization · Review Before Relying On This Record</p>}<dl>
        <div><dt>Filing Reference</dt><dd>{row.filingReference??'Not Recorded'}</dd></div>
        <div><dt>Payment Receipt</dt><dd>{row.paymentReference??'Not Recorded'}</dd></div>
      </dl></div>{canEdit&&<button className="btn secondary small" type="button" disabled={typeof entry==='object'&&entry?.id===row.id} onClick={()=>setEntry(row)}>Edit References</button>}
    </div>)}
    {entry!==null&&<FilingEditor key={entry==='new'?authority+'-new':entry.id} path={path} authority={authority} entry={entry==='new'?null:entry} finalizedAt={tracker.finalizedAt} onCancel={()=>setEntry(null)} onSaved={()=>{setEntry(null);void q.refetch();}}/>}
    {tracker.history.length>0&&<details className="wf-statutory-history"><summary>Recent Change History</summary><ul>
      {tracker.history.filter(row=>row.authority===authority).map(row=><li key={row.id}>{row.scopeLabel} · Revision {row.revision} · <time dateTime={row.recordedAt}>{new Date(row.recordedAt).toLocaleString()}</time> · Filing: {row.filingReference??'Not Recorded'} · Receipt: {row.paymentReference??'Not Recorded'}</li>)}
    </ul>{!tracker.history.some(row=>row.authority===authority)&&<p className="form-help">No recent changes for this authority.</p>}</details>}
   </div>}
  </div>
 </details>;
}

function FilingEditor({path,authority,entry,finalizedAt,onCancel,onSaved}:{path:string;authority:Authority;entry:Entry|null;finalizedAt:string;onCancel:()=>void;onSaved:()=>void}){
 const {session}=useApp();
 const [expectedFinalizedAt]=useState(finalizedAt);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState('');
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();setSaving(true);setError('');
  try{
   const fields=new FormData(event.currentTarget);
   await api(path,'POST',{
    authority,scopeLabel:entry?.scopeLabel??String(fields.get('scope')??''),
    filingReference:String(fields.get('filing')??''),paymentReference:String(fields.get('payment')??''),
    confirm:fields.get('confirm')==='on',expectedFinalizedAt,expectedVersion:entry?.id??null,
   },session.csrf);
   onSaved();
  }catch(error){setError(error instanceof Error?error.message:'Unable To Save Filing References.');}
  finally{setSaving(false);}
 }
 return <form className="wf-statutory-editor" onSubmit={submit}>
  <h4>{entry?'Edit Filing Record':'Add Filing Record'}</h4>
  <div className="wf-statutory-fields">
   <label className="field"><span>Registration Or Work State Label</span><input name="scope" maxLength={64} defaultValue={entry?.scopeLabel??''} readOnly={!!entry} placeholder={authority==='pt'?'Gujarat (Ahmedabad)':'Main Establishment'} required/></label>
   <label className="field"><span>{authority==='tds'?'Quarterly Filing Acknowledgment':'Filing Acknowledgment Number'}</span><input name="filing" maxLength={100} defaultValue={entry?.filingReference??''} autoComplete="off"/></label>
   <label className="field"><span>Payment Receipt Reference</span><input name="payment" maxLength={100} defaultValue={entry?.paymentReference??''} autoComplete="off"/></label>
  </div>
  <p className="form-help">Use reference numbers only, not employee IDs, credentials, or bank details. For a cleared payment use its receipt reference, not an unpaid challan number. Leave unrecorded references blank.</p>
  <label className="wf-statutory-confirm"><input type="checkbox" name="confirm" required/> I have checked these references against the external records.</label>
  {error&&<p role="alert" className="form-error">{error}</p>}
  <div className="wf-statutory-toolbar"><button type="submit" className="btn" disabled={saving}>{saving?'Saving…':'Save References'}</button><button type="button" className="btn secondary" disabled={saving} onClick={onCancel}>Cancel</button></div>
 </form>;
}
