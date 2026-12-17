'use client';
import {CompactActionIcon} from './compact-action-icon';

import {useState} from 'react';
import {BarChart3,BriefcaseBusiness,CalendarDays,ChevronLeft,ChevronRight,Clock3,LockKeyhole,Search,SlidersHorizontal,Users,Wallet,X} from 'lucide-react';
import {useApp,useData,getLocalSessionToken,Loading,Failure,Empty,Modal} from './core';
import {ReportPresets} from './report-presets';
import './reports-center.css';
import './reports-maintenance.css';

const reports=[
 {name:'employees',label:'Employee directory',resource:'employees',category:'People',icon:Users,snapshot:true},
 {name:'attendance',label:'Attendance records',resource:'attendance',category:'Attendance',icon:Clock3},
 {name:'leave',label:'Time off & leave',resource:'leave',category:'Attendance',icon:CalendarDays},
 {name:'payroll-items',label:'Employee payroll',resource:'payroll',category:'Finance',icon:Wallet},
 {name:'payroll',label:'Payroll runs',resource:'payroll',category:'Finance',icon:BarChart3},
 {name:'expenses',label:'Expense claims',resource:'expenses',category:'Finance',icon:Wallet},
 {name:'assets',label:'Asset inventory',resource:'assets',category:'Operations',icon:BriefcaseBusiness,snapshot:true},
 {name:'goals',label:'Performance goals',resource:'performance',category:'People',icon:BarChart3},
 {name:'candidates',label:'Recruitment pipeline',resource:'recruitment',category:'People',icon:Users}
];
const categories=['All reports','People','Attendance','Finance','Operations'];
const formats=[
  {name:'Excel',extension:'xlsx',mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',signature:'PK'},
  {name:'CSV',extension:'csv',mime:'text/csv'},
  {name:'PDF',extension:'pdf',mime:'application/pdf',signature:'%PDF-'},
] as const;
type Format=typeof formats[number];
type Report=typeof reports[number];
type Filters={from:string;to:string;departmentId?:string;branchId?:string};
type ReportColumn={key:string;label:string;kind?:string};
type ReportRow=Record<string,string|number|null>;
const emptyDates={from:'',to:''};
const isoDay=(day:Date)=>day.toISOString().slice(0,10);
const toParams=(filters:Filters)=>new URLSearchParams(Object.entries(filters).filter(([,value])=>Boolean(value)));
const validRange=({from,to}:Filters)=>!from||!to||from<=to;

export function ReportsPage(){
  const access=useData('reports/access');
  return <div className="rc">
    <header className="rc-header"><div className="rc-heading-icon"><BarChart3 size={24} aria-hidden="true"/></div><h1>Reports &amp; analytics</h1></header>
    {access.isLoading?<Loading/>:access.error?<Failure error={access.error} retry={()=>access.refetch()}/>:
      access.data?.available?<AvailableReportsPage/>:<ReportsMaintenance/>}
  </div>;
}

function ReportsMaintenance(){
  return <section className="reports-maintenance" aria-labelledby="reports-maintenance-title">
    <div className="reports-maintenance-backdrop" aria-hidden="true">
      <div className="rc-cards">{reports.slice(0,6).map(report=><article className="rc-card" key={report.name}><report.icon size={24}/><h3>{report.label}</h3></article>)}</div>
    </div>
    <div className="reports-maintenance-overlay"><div className="reports-maintenance-message" role="status">
      <span className="reports-maintenance-icon"><LockKeyhole size={28}/></span><h2 id="reports-maintenance-title">Under Maintenance</h2>
    </div></div>
  </section>;
}

function AvailableReportsPage(){
  const {can,notify,session}=useApp();
  const [search,setSearch]=useState(''),[category,setCategory]=useState('All reports');
  const [filters,setFilters]=useState<Filters>(emptyDates),[selected,setSelected]=useState<Report|null>(null);
  const [busy,setBusy]=useState<string|null>(null),[downloadMessage,setDownloadMessage]=useState<{text:string;error?:boolean}|null>(null);
  const departments=useData('departments?pageSize=500',can('organization'));
  const branches=useData('branches?pageSize=500',can('organization'));
  const allowed=reports.filter(report=>can('reports','EXPORT')&&can(report.resource,'EXPORT'));
  const visible=allowed.filter(report=>(category==='All reports'||report.category===category)&&report.label.toLowerCase().includes(search.trim().toLowerCase()));
  const datesValid=validRange(filters);
  const timezone=session.company?.timezone??'Asia/Kolkata';
  function lastDays(days:number){
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
    const to=['year','month','day'].map(type=>today.find(part=>part.type===type)?.value).join('-');
    const from=isoDay(new Date(Date.parse(to)-(days-1)*86_400_000));
    setFilters(current=>({...current,from,to}));
  }
  async function download(report:Report,format:Format,specific=filters){
    if(busy||!validRange(specific)||(report.name==='candidates'&&specific.branchId))return;
    const key=report.name+':'+format.extension;
    setBusy(key);setDownloadMessage(null);
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),60_000);
    try{
      const token=getLocalSessionToken(),params=toParams(specific);
      params.set('format',format.extension);
      const response=await fetch('/api/reports/'+report.name+'?'+params,{
        credentials:'include',cache:'no-store',signal:controller.signal,
        headers:token?{'X-TCW-Local-Session':token}:{},
      });
      if(!response.ok){
        const failure=await response.json().catch(()=>null);
        throw new Error(failure?.message??'Could not download the report.');
      }
      if(response.headers.get('content-type')?.split(';')[0].toLowerCase()!==format.mime)
        throw new Error('The server did not return a '+format.name+' file. Please try again.');
      const file=await response.blob();
      if(!file.size||('signature' in format&&await file.slice(0,format.signature.length).text()!==format.signature))
        throw new Error('The download was incomplete. Please try again.');
      const url=URL.createObjectURL(file),link=document.createElement('a');
      link.href=url;link.download='tcw-hr-'+report.name+'-'+isoDay(new Date())+'.'+format.extension;
      document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30_000);
      const text=format.name+' report downloaded.';
      if(selected)setDownloadMessage({text});else notify(text);
    }catch(error){
      const text=controller.signal.aborted?'The download took too long. Please try again.':error instanceof Error?error.message:'Could not download the report.';
      if(selected)setDownloadMessage({text,error:true});else notify(text,true);
    }finally{clearTimeout(timeout);setBusy(null);}
  }

  function exportActions(report:Report){
    return <div className="rc-downloads">{formats.map(format=><button key={format.extension} type="button" className="btn secondary"
      disabled={!!busy||!datesValid||(report.name==='candidates'&&!!filters.branchId)}
      aria-label={'Download '+report.label+' as '+format.name} title={'Download '+format.name} data-compact-action="" aria-busy={busy===report.name+':'+format.extension} onClick={()=>void download(report,format)}>
      <CompactActionIcon kind={busy===report.name+':'+format.extension?'busy':format.extension}/>
    </button>)}</div>;
  }

  return <>
    <section className="rc-filter-panel" aria-label="Report filters">
      <div className="rc-filter-head"><div><SlidersHorizontal size={18} aria-hidden="true"/><h2>Filters</h2></div>
        <button type="button" className="text-button" onClick={()=>setFilters(emptyDates)}>Reset filters</button></div>
      <div className="rc-filter-grid">
        <label>From date<input aria-label="From date" type="date" value={filters.from} onChange={e=>setFilters({...filters,from:e.target.value})}/></label>
        <label>To date<input aria-label="To date" type="date" value={filters.to} onChange={e=>setFilters({...filters,to:e.target.value})}/></label>
        {can('organization')&&<>
          <label>Department<select aria-label="Department" value={filters.departmentId??''} onChange={e=>setFilters({...filters,departmentId:e.target.value})}>
            <option value="">All departments</option>{departments.data?.items?.map((row:{id:string;name:string})=><option key={row.id} value={row.id}>{row.name}</option>)}
          </select></label>
          <label>Branch<select aria-label="Branch" value={filters.branchId??''} onChange={e=>setFilters({...filters,branchId:e.target.value})}>
            <option value="">All branches</option>{branches.data?.items?.map((row:{id:string;name:string})=><option key={row.id} value={row.id}>{row.name}</option>)}
          </select></label>
        </>}
      </div>
      <div className="rc-date-options">
        <button type="button" className="text-button" onClick={()=>setFilters(current=>({...current,...emptyDates}))}>All dates</button>
        <button type="button" className="text-button" onClick={()=>lastDays(7)}>Last 7 days</button>
        <button type="button" className="text-button" onClick={()=>lastDays(30)}>Last 30 days</button>
      </div>
      {!datesValid&&<p className="rc-error" role="alert">Choose a valid date range.</p>}
    </section>

    <div className="rc-library-head"><h2>Report library <span>{visible.length}</span></h2><label className="rc-search"><Search size={17} aria-hidden="true"/>
      <input aria-label="Search reports" placeholder="Search reports…" value={search} onChange={e=>setSearch(e.target.value)}/>
      {search&&<button type="button" aria-label="Clear report search" onClick={()=>setSearch('')}><X size={15}/></button>}
    </label></div>
    <div className="rc-categories" aria-label="Report categories">
      {categories.map(item=><button type="button" aria-pressed={category===item} key={item} onClick={()=>setCategory(item)}>{item}</button>)}
    </div>
    <div className="rc-cards">{visible.map(report=><article className="rc-card" key={report.name}>
      <div className="rc-card-top"><span className={'rc-card-icon '+report.category.toLowerCase()}><report.icon size={20} aria-hidden="true"/></span><span>{report.category}</span></div>
      <h3>{report.label}</h3>
      {report.name==='candidates'&&filters.branchId&&<p className="rc-error">Clear the branch filter for this report.</p>}
      <div className="rc-card-actions">
        <button type="button" className="btn primary" aria-label={'View '+report.label} title={'View '+report.label} data-compact-action="" disabled={!datesValid||(report.name==='candidates'&&!!filters.branchId)} onClick={()=>{setDownloadMessage(null);setSelected(report);}}><CompactActionIcon kind="eye"/></button>
        {exportActions(report)}
      </div>
    </article>)}</div>
    {!visible.length&&<Empty title={allowed.length?'No matching reports':'No reports available'}/>}

    <ReportPresets reports={allowed} filters={filters} valid={datesValid} busy={!!busy}
      apply={(name,stored)=>{setDownloadMessage(null);setFilters(stored);setSelected(allowed.find(report=>report.name===name)??null);}}
      download={async(name,stored)=>{const report=allowed.find(row=>row.name===name);if(report)await download(report,formats[1],stored);}}/>
    {selected&&<ReportPreview key={selected.name} report={selected} filters={filters} close={()=>setSelected(null)} actions={exportActions(selected)} message={downloadMessage}/>}
  </>;
}

function ReportPreview({report,filters,close,actions,message}:{report:Report;filters:Filters;close:()=>void;actions:React.ReactNode;message:{text:string;error?:boolean}|null}){
  const [requestedPage,setPage]=useState(1);
  const params=toParams(filters);
  const query=useData('reports/'+report.name+'?preview=true&'+params+'&page='+requestedPage+'&pageSize=25',true,false);
  const rows:ReportRow[]=query.data?.items??[];
  const columns:ReportColumn[]=query.data?.columns??Object.keys(rows[0]??{}).filter(key=>key!=='id'&&!key.endsWith('Id')).map(key=>({key,label:key.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/^./,letter=>letter.toUpperCase())}));
  const page=query.data?.page??requestedPage,pageSize=query.data?.pageSize??25,total=query.data?.total??0;
  const pages=Math.max(1,Math.ceil(total/pageSize));
  const range=report.snapshot?'Current records':filters.from&&filters.to?filters.from+' to '+filters.to:filters.from?'From '+filters.from:filters.to?'Through '+filters.to:'All dates';
  return <Modal wide className="report-dialog" title={report.label} onClose={close}>
    <div className="report-dialog-toolbar"><div><strong>{range}</strong>{query.data&&<small>{total.toLocaleString('en-IN')} {total===1?'record':'records'}</small>}</div>{actions}</div>
    {message&&<p className={message.error?'rc-error':'rc-download-status'} role={message.error?'alert':'status'}>{message.text}</p>}
    {query.isLoading?<Loading/>:query.error?<Failure error={query.error} retry={()=>query.refetch()}/>:
      !rows.length?<Empty title="No records for these filters"/>:
      <div className="report-dialog-table" role="region" aria-label={report.label+' data'} tabIndex={0}>
        <table><thead><tr><th scope="col">#</th>{columns.map(column=><th scope="col" key={column.key}>{column.label}</th>)}</tr></thead>
          <tbody>{rows.map((row,index)=><tr key={(page-1)*pageSize+index}>
            <td data-label="Row" className="report-row-number">{(page-1)*pageSize+index+1}</td>
            {columns.map(({key,label,kind})=><td key={key} data-label={label}><span className={kind==='status'&&row[key]?'report-cell-status':undefined}>
              {typeof row[key]==='number'&&kind==='amount'?new Intl.NumberFormat('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(row[key])):row[key]??'—'}
            </span></td>)}
          </tr>)}</tbody>
        </table>
      </div>}
    {total>0&&<footer className="report-dialog-footer"><span>Page {page} of {pages}</span>
      <div><button type="button" className="btn secondary" aria-label="Previous report page" disabled={page<=1||query.isFetching} onClick={()=>setPage(page-1)}><ChevronLeft size={17}/></button>
        <button type="button" className="btn secondary" aria-label="Next report page" disabled={page>=pages||query.isFetching} onClick={()=>setPage(page+1)}><ChevronRight size={17}/></button></div>
    </footer>}
  </Modal>;
}
