'use client';
import React,{useState} from 'react';
import Link from 'next/link';
import {Activity,ArrowUpRight,Building2,ChevronRight,CircleDollarSign,Headphones,PhoneCall,RefreshCw,Search,TrendingUp,Users,Wallet} from 'lucide-react';
import {Avatar,Badge,Modal,currencyValue,displayDate,useApp} from './core';
import {readable,type Row} from './config';

type ModuleItem=readonly string[];
export function PlatformModuleFinder({items,current,icons,onClose}:{items:ReadonlyArray<ModuleItem>;current:string;icons:Record<string,React.ElementType>;onClose:()=>void}){
 const [query,setQuery]=useState('');
 const modules=items.filter(([key,label])=>[key,label].some(value=>value.toLowerCase().includes(query.trim().toLowerCase())));
 return <Modal title="Find A Module" className="studio-finder" onClose={onClose}>
  <label className="studio-finder-input"><Search size={19} aria-hidden="true"/><input autoFocus type="search" aria-label="Search Modules" placeholder="Search Modules…" value={query} onChange={event=>setQuery(event.target.value)}/></label>
  <nav className="studio-finder-list" aria-label="Available Modules">{modules.map(([key,label])=>{const Icon=icons[key]??Activity;return <Link href={'/'+key} aria-current={current===key?'page':undefined} key={key} onClick={onClose}><Icon size={18} aria-hidden="true"/><span>{label}</span><ChevronRight size={16} aria-hidden="true"/></Link>})}</nav>
  {!modules.length&&<p className="studio-quiet" role="status">No Matching Modules</p>}
 </Modal>
}

const numeric=(value:unknown)=>{const n=Number(value);return Number.isFinite(n)?n:0;};
const count=(n:number)=>new Intl.NumberFormat('en-IN').format(n);
const stageNames=['LEAD','CONTACTED','DEMO','QUOTATION','NEGOTIATION','WON','LOST'];
const statusGroups=[{label:'Active',color:'active',matches:(r:Row)=>r.status==='ACTIVE'},{label:'On Trial',color:'trial',matches:(r:Row)=>r.status==='TRIAL'},{label:'Needs Attention',color:'attention',matches:(r:Row)=>['SUSPENDED','EXPIRED'].includes(r.status)},{label:'Other',color:'other',matches:(r:Row)=>!['ACTIVE','TRIAL','SUSPENDED','EXPIRED'].includes(r.status)}];
function StudioLink({href,children}:{href:string;children:React.ReactNode}){return <Link className="studio-inline-link" href={href}>{children}<ArrowUpRight size={15} aria-hidden="true"/></Link>}
function StudioPanel({title,action,children,className=''}:{title:string;action?:React.ReactNode;children:React.ReactNode;className?:string}){
 return <section className={'studio-panel '+className}><header className="studio-panel-head"><h2>{title}</h2>{action}</header>{children}</section>
}
function CompanyMix({rows}:{rows:Row[]}){
 const series=statusGroups.map(g=>({...g,value:rows.filter(g.matches).length}));let offset=0;
 return <div className="studio-company-mix">
  <div className="studio-ring"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="50" pathLength="100" className="studio-ring-track"/>{series.map(({color,value})=>{const portion=rows.length?value/rows.length*100:0;const start=offset;offset+=portion;return portion>0&&<circle key={color} cx="60" cy="60" r="50" pathLength="100" transform="rotate(-90 60 60)" className={'studio-ring-'+color} strokeDasharray={portion+' '+(100-portion)} strokeDashoffset={-start}/>})}</svg><div><strong>{count(rows.length)}</strong><span>Companies</span></div></div>
  <dl className="studio-legend">{series.map(({label,color,value})=><div key={label}><dt><i className={'tone-'+color}/>{label}</dt><dd>{count(value)}</dd></div>)}</dl>
 </div>
}
function invoiceMonths(invoices:Row[],months:number,end:Date){
 const results=new Map<string,{label:string,total:number,count:number}>();
 for(let delta=months-1;delta>=0;delta--){const date=new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth()-delta,1));results.set(date.toISOString().slice(0,7),{label:new Intl.DateTimeFormat('en-IN',{month:'short',year:'numeric',timeZone:'UTC'}).format(date),total:0,count:0});}
 for(const r of invoices){if(['VOID','CANCELED','CANCELLED'].includes(r.status))continue;const item=results.get(String(r.createdAt??'').slice(0,7));if(item){item.total+=Math.max(0,numeric(r.total));item.count++;}}
 return [...results.values()];
}
function BillingChart({invoices,currency}:{invoices:Row[];currency:string}){
 const [period,setPeriod]=useState(6),[mode,setMode]=useState<'total'|'count'>('total');
 const rows=invoiceMonths(invoices,period,new Date()),max=Math.max(1,...rows.map(row=>row[mode]));
 const value=(n:number)=>mode==='count'?count(n):currencyValue(n,currency);
 return <StudioPanel title="Invoices Issued" className="studio-chart-card" action={<div className="studio-chart-controls" role="group" aria-label="Invoice Chart Controls">
  <select aria-label="Invoice Metric" value={mode} onChange={event=>setMode(event.target.value==='count'?'count':'total')}><option value="total">Amount</option><option value="count">Count</option></select>
  <select aria-label="Invoice Period" value={period} onChange={event=>setPeriod(event.target.value==='12'?12:6)}><option value="6">6 Months</option><option value="12">12 Months</option></select>
 </div>}>
  <div className="studio-chart-meta"><strong>{value(rows.reduce((sum,row)=>sum+row[mode],0))}</strong><span>{mode==='count'?'Invoices':'Invoiced Amount'}</span></div>
  {rows.some(r=>r.count>0)?<ol className="studio-chart" aria-label="Invoices By Issue Month">{rows.map(row=><li key={row.label} aria-label={row.label+': '+value(row[mode])}><div className="studio-chart-column" title={row.label+': '+value(row[mode])}><span style={{height:(row[mode]/max*100)+'%'}}/></div><time aria-hidden="true">{row.label.split(' ')[0]}</time><span className="sr-only">{row.label}: {value(row[mode])}</span></li>)}</ol>:<p className="studio-quiet">No Invoices In This Period</p>}
 </StudioPanel>
}
export function PlatformStudioOverview({data,refresh,busy}:{data:Row;refresh:()=>void;busy:boolean}){
 const {can,session,currency}=useApp();
 const [showAllActivity,setShowAllActivity]=useState(false);
 const companies:Row[]=data.companies??[],invoices:Row[]=data.invoices??[],trials:Row[]=data.trials??[],leads:Row[]=data.leads??[],tickets:Row[]=data.support??[],activity:Row[]=(data.activity??[]).filter((row:Row)=>!/^(auth|session|user_session)$/i.test(String(row.entity??''))&&!/(?:^|[ _-])(login|logout|session)(?:$|[ _-])/i.test(String(row.action??'')));
 const invoiceRows=invoices.filter(r=>!['VOID','CANCELED','CANCELLED'].includes(r.status));
 const paid=invoiceRows.reduce((sum,r)=>sum+Math.max(0,numeric(r.paidAmount)),0),open=invoiceRows.reduce((sum,r)=>sum+Math.max(0,numeric(r.total)-numeric(r.paidAmount)),0);
 const ratio=paid+open>0?Math.round(100*paid/(paid+open)):null;
 const openTickets=tickets.filter(r=>r.status!=='RESOLVED'),followups=trials.filter(r=>r.needsCall||r.tenantStatus==='TRIAL');
 const summary=data.trialSummary??{},active=companies.filter(row=>row.status==='ACTIVE').length;
 const metrics=[
  {label:'Active Companies',value:count(active),hint:count(companies.length)+' Total Companies',permission:'tenants',href:'/companies',Icon:Building2},
  {label:'Employees',value:count(numeric(data.employeeCount)),hint:'Across Customer Companies',permission:'tenants',href:'/companies',Icon:Users},
  {label:'Trial Calls Due',value:count(numeric(summary.callDue)),hint:count(numeric(summary.expiringSoon))+' Expiring Soon',permission:'tenants',href:'/trials',Icon:PhoneCall},
  {label:'Outstanding Balance',value:currencyValue(open,currency),hint:'Across Open Invoices',permission:'billing',href:'/invoices',Icon:CircleDollarSign}
 ].filter(metric=>can(metric.permission));
 return <div className="studio-overview">
  <header className="studio-overview-head"><div><p className="studio-kicker"><span/>Platform Workspace</p><h1>Admin Overview</h1><p data-ui-verbatim="true">Welcome back, {String(session.user.name??'Admin').trim().split(/\s+/)[0]||'Admin'}.</p></div><div className="studio-overview-actions"><button className="btn secondary" onClick={refresh} disabled={busy} type="button"><RefreshCw size={16} className={busy?'spin':undefined} aria-hidden="true"/>Refresh</button>{can('tenants')&&<Link className="btn primary" href="/companies">Manage Companies<ArrowUpRight size={16} aria-hidden="true"/></Link>}</div></header>
  {metrics.length>0&&<div className="studio-metrics" aria-label="Platform Totals">{metrics.map(({label,value,hint,href,Icon})=><Link className="studio-metric" key={label} href={href}><div><span><Icon size={17}/>{label}</span><ArrowUpRight size={15} aria-hidden="true"/></div><strong>{value}</strong><small>{hint}</small></Link>)}</div>}
  {(can('tenants')||can('billing'))&&<div className="studio-overview-grid">
   {can('tenants')&&<StudioPanel title="Company Portfolio" action={<StudioLink href="/companies">View Companies</StudioLink>}><CompanyMix rows={companies}/></StudioPanel>}
   {can('billing')&&<section className="studio-billing"><header className="studio-panel-head"><h2><Wallet size={18}/>Revenue &amp; Billing</h2><StudioLink href="/invoices">View Billing</StudioLink></header><span>Payments Received</span><strong>{currencyValue(paid,currency)}</strong><div className="studio-billing-bar"><progress max={100} value={ratio??0} aria-label="Share Of Invoice Balance Collected"/><div><span>{ratio===null?'No Invoice Balance':ratio+'% Collected'}</span><span>{currencyValue(open,currency)} Outstanding</span></div></div></section>}
  </div>}
  {can('billing')&&<BillingChart invoices={invoices} currency={currency}/>}
  {(can('tenants')||can('support')||can('sales'))&&<div className="studio-overview-grid studio-lists">
   {can('tenants')&&<StudioPanel title="Trial Follow-Ups" action={<StudioLink href="/trials">Open Trials</StudioLink>}>{followups.length?<ul>{followups.slice(0,5).map(r=><li key={r.id}><Link href="/trials"><Avatar name={r.company}/><span><strong>{r.company}</strong><small>{r.trialEndsAt?'Ends '+displayDate(r.trialEndsAt):'Trial'}</small></span><Badge value={r.needsCall?'CALL_DUE':r.followupStatus}/></Link></li>)}</ul>:<p className="studio-quiet">No Trial Follow-Ups</p>}</StudioPanel>}
   {can('support')&&<StudioPanel title="Support Queue" action={<StudioLink href="/support">Open Tickets</StudioLink>}>{openTickets.length?<ul>{openTickets.slice(0,5).map(r=><li key={r.id}><Link href="/support"><Headphones size={17}/><span><strong>{r.subject}</strong><small>{r.ticketNumber}</small></span><Badge value={r.status}/></Link></li>)}</ul>:<p className="studio-quiet">No Open Tickets In The Latest Queue</p>}</StudioPanel>}
   {can('sales')&&<StudioPanel title="Sales Pipeline" action={<StudioLink href="/leads">Open Pipeline</StudioLink>}><div className="studio-pipeline">{stageNames.map(stage=>{const items=leads.filter(r=>r.stage===stage).length;return <div key={stage}><span>{readable(stage.toLowerCase())}</span><progress value={items} max={Math.max(1,leads.length)} aria-label={readable(stage.toLowerCase())}/><strong>{count(items)}</strong></div>})}</div></StudioPanel>}
  </div>}
  {can('tenants')&&<StudioPanel title="Recent Companies" className="studio-company-list" action={<StudioLink href="/companies">View All</StudioLink>}>{companies.length?<ul>{companies.slice(0,5).map(r=><li key={r.id}><Link href={'/companies?search='+encodeURIComponent(String(r.code??r.name??''))}><Avatar name={r.name}/><span><strong>{r.name}</strong><small data-ui-verbatim="true">{r.code} · {r.plan}</small></span><Badge value={r.status}/></Link></li>)}</ul>:<p className="studio-quiet">No Customer Companies Yet</p>}</StudioPanel>}
  {can('audit')&&<StudioPanel title="Recent Activity" action={activity.length>4?<button type="button" className="btn secondary small" onClick={()=>setShowAllActivity(v=>!v)} aria-expanded={showAllActivity}>{showAllActivity?'Show Less':'Show More'}</button>:undefined}>{activity.length?<ul>{activity.slice(0,showAllActivity?activity.length:4).map(r=><li key={r.id}><div><Activity size={17}/><span><strong>{readable(String(r.action??'Activity').toLowerCase())}</strong><small>{readable(String(r.entity??''))} · {displayDate(r.createdAt)}</small></span></div></li>)}</ul>:<p className="studio-quiet">No Recent Activity</p>}</StudioPanel>}
 </div>
}
