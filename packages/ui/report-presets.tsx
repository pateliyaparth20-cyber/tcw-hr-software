'use client';
import {useState,type FormEvent} from 'react';
import {Bookmark, CalendarClock, Download, Trash2} from 'lucide-react';
import {useApp,useData} from './core';
import './report-presets.css';

type Filters={from:string;to:string;departmentId?:string;branchId?:string};
type Preset={id:string;name:string;report:string;filters:Filters;cadence:string|null;nextAt:string|null;lastFrom:string|null;lastTo:string|null};

export function ReportPresets({reports,filters,valid,apply,download,busy}:{
  reports:{name:string;label:string}[];filters:Filters;valid:boolean;busy:boolean;
  apply:(report:string,filters:Filters)=>void;download:(report:string,filters:Filters)=>Promise<void>;
}){
  const query=useData('reports/preferences',!!reports.length,30000);
  const {mutate}=useApp();
  const [name,setName]=useState(''),[report,setReport]=useState(''),[cadence,setCadence]=useState('');
  const [submitting,setSubmitting]=useState(''),[error,setError]=useState('');
  const presets:Preset[]=query.data?.items??[];
  const reportName=reports.some(row=>row.name===report)?report:reports[0]?.name??'';
  const availability=Object.fromEntries(reports.map(row=>[row.name,row.label]));
  if(!reports.length)return null;
  async function save(event:FormEvent){
    event.preventDefault();
    if(!name.trim()||!reportName||!valid)return;
    setSubmitting('save');setError('');
    try{
      const {from,to,departmentId,branchId}=filters;
      await mutate('reports/preferences','POST',{name,report:reportName,from,to,...(departmentId?{departmentId}:{}),...(branchId?{branchId}:{}),...(cadence?{cadence}:{})});
      setName('');
    }catch(failure){setError(failure instanceof Error?failure.message:'Unable to save this report.');}
    finally{setSubmitting('');}
  }
  async function remove(id:string){
    setSubmitting(id);setError('');
    try{await mutate('reports/preferences/'+id,'DELETE');}
    catch(failure){setError(failure instanceof Error?failure.message:'Unable to remove this report.');}
    finally{setSubmitting('');}
  }
  return <section className="rc-filter-panel report-presets" aria-labelledby="report-presets-title">
    <div className="rc-filter-head"><div><Bookmark size={19} aria-hidden="true"/><h2 id="report-presets-title">Saved & scheduled reports</h2></div></div>
    <form onSubmit={save} className="report-presets-form">
      <label>Name<input required maxLength={70} placeholder="e.g. Weekly attendance" value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>Report<select value={reportName} onChange={e=>setReport(e.target.value)}>{reports.map(row=><option key={row.name} value={row.name}>{row.label}</option>)}</select></label>
      <label>Schedule<select value={cadence} onChange={e=>setCadence(e.target.value)}><option value="">Save filters only</option><option value="DAILY">Daily at 9:00 AM</option><option value="WEEKLY">Mondays at 9:00 AM</option></select></label>
      <button type="submit" className="btn primary" disabled={!!submitting||!valid||!name.trim()}>{submitting==='save'?'Saving…':'Save report'}</button>
    </form>
    {cadence&&<p>Schedules use company time. Daily reports cover the previous day. Monday reports cover the previous week.</p>}
    {error&&<p role="alert">{error}</p>}
    {query.isError&&!query.data&&<p role="status">Saved reports are temporarily unavailable.</p>}
    {!!presets.length&&<ul>{presets.map(preset=><li key={preset.id}>
      <div><strong>{preset.name}</strong><small>{availability[preset.report]??'Report unavailable'}
        {preset.lastTo?<> · Latest {preset.lastFrom?.slice(0,10)} to {preset.lastTo.slice(0,10)}</>:preset.cadence?<> · {preset.cadence==='DAILY'?'Daily':'Weekly'}</>:null}</small></div>
      <div className="report-presets-actions">
        {availability[preset.report]&&<button type="button" className="btn secondary" onClick={()=>apply(preset.report,preset.filters)}>Apply filters</button>}
        {availability[preset.report]&&preset.lastFrom&&preset.lastTo&&<button type="button" className="btn secondary" disabled={busy} onClick={()=>void download(preset.report,{...preset.filters,from:preset.lastFrom!.slice(0,10),to:preset.lastTo!.slice(0,10)})}><Download size={15} aria-hidden="true"/>Latest CSV</button>}
        {preset.cadence&&<CalendarClock size={16} aria-label="Scheduled"/>}
        <button type="button" className="btn secondary" disabled={!!submitting} aria-label={'Remove '+preset.name} onClick={()=>void remove(preset.id)}><Trash2 size={15} aria-hidden="true"/></button>
      </div>
    </li>)}</ul>}
  </section>;
}
