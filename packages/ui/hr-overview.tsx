'use client';
import {CompactActionIcon} from './compact-action-icon';
import React,{useEffect,useId,useState} from 'react';
import Link from 'next/link';
import {createPortal} from 'react-dom';
import {Users,UserCheck,CalendarDays,Wallet,Plus,Download,ArrowUpRight,ArrowRight,X,Check,LayoutDashboard,ChartNoAxesCombined,Sparkles,Loader2,Search} from 'lucide-react';
import {ClockWeather} from './clock-weather';
import {CloudSun} from 'lucide-react';
import {Avatar,Modal,api,currencyValue,displayDate,type Session} from './core';
import {hrFormatLocale} from './hr-login-locale';
import {Row,readable} from './config';
import {attendanceTrendData} from './dashboard-chart';
import {overviewSnapshot,overviewDistribution} from './overview-data';
import './hr-overview.css';

type Series=ReturnType<typeof attendanceTrendData>;
function formatDashboardDate(day:string){
 const value=new Date(day+'T00:00:00Z');
 if(!Number.isFinite(value.getTime()))return '—';
 return new Intl.DateTimeFormat(hrFormatLocale(),{day:'numeric',month:'short',year:'numeric',timeZone:'UTC',calendar:'gregory'}).format(value);
}

function Trend({series}:{series:Series}){
 const id=useId().replace(/:/g,''),[hover,setHover]=useState<number|null>(null),{days,values,max}=series,points=values.map((v,i)=>[42+i*79,156-v/max*125]),line=points.map(([x,y],i)=>(i?'L':'M')+x+','+y).join(' '),area=line+' L516,156 L42,156 Z';
 return <div className="an-line-chart"><svg viewBox="0 0 550 192" role="img" aria-labelledby={id+'title '+id+'desc'}><title id={id+'title'}>Present employees over the last seven days</title><desc id={id+'desc'}>{days.map((d,i)=>`${d}: ${values[i]} present`).join('; ')}</desc><defs><linearGradient id={id+'fill'} x1="0" x2="0" y1="0" y2="1"><stop stopColor="#3977f9" stopOpacity=".22"/><stop offset="1" stopColor="#3977f9" stopOpacity="0"/></linearGradient></defs>{[0,.25,.5,.75,1].map(t=><g key={t}><line x1="36" x2="536" y1={156-t*125} y2={156-t*125} stroke="#e8edf4" strokeDasharray="4 5"/><text x="26" y={160-t*125} textAnchor="end" fontSize="10" fill="#9aa5b5">{max*t}</text></g>)}<path className="an-chart-area" d={area} fill={`url(#${id}fill)`}/><path className="an-chart-line" d={line} stroke="#3676f8" strokeWidth="2.5" fill="none" pathLength="1"/>{points.map(([x,y],i)=><g key={days[i]}><text x={x} y="181" textAnchor="middle" fill="#919cad" fontSize="10">{new Date(days[i]+'T00:00:00Z').toLocaleDateString('en',{day:'numeric',month:'short',timeZone:'UTC'})}</text><circle cx={x} cy={y} r={hover===i?5:3} fill="#3977f9" stroke="#fff" strokeWidth="2"/><circle cx={x} cy={y} r="15" fill="transparent" tabIndex={0} aria-label={`${days[i]}: ${values[i]} present`} onFocus={()=>setHover(i)} onBlur={()=>setHover(null)} onMouseEnter={()=>setHover(i)} onMouseLeave={()=>setHover(null)}/></g>)}{hover!==null&&<g transform={`translate(${Math.min(410,Math.max(40,points[hover][0]-52))},${Math.max(5,points[hover][1]-52)})`}><rect width="112" height="39" rx="7" fill="#fff" stroke="#dde6f2"/><text x="10" y="15" fontSize="9" fill="#8895a8">{displayDate(days[hover])}</text><text x="10" y="29" fontSize="11" fontWeight="600" fill="#2a3c57">{values[hover]} present</text></g>}</svg></div>;
}
function ActiveDays({series}:{series:Series}){
 const {days,values,max}=series,peak=Math.max(0,...values),[selected,setSelected]=useState<number|null>(null),active=selected??(peak?values.indexOf(peak):-1);
 return <section className="ov-panel an-active"><div className="an-card-head"><h2>Most active day</h2><span>Last 7 days</span></div><div className="an-day-bars">{days.map((day,i)=><button key={day} className={active===i?'active':''} onClick={()=>setSelected(i)} aria-label={new Date(day+'T00:00:00Z').toLocaleDateString('en',{weekday:'long',timeZone:'UTC'})+': '+values[i]+' present'} aria-pressed={active===i}><strong>{values[i]}</strong><span><i style={{height:(values[i]/max*100)+'%'}}/></span><small>{new Date(day+'T00:00:00Z').toLocaleDateString('en',{weekday:'short',timeZone:'UTC'})}</small></button>)}</div></section>;
}
function AttendanceGauge({rate,present,total}:{rate:number;present:number;total:number}){
 return <section className="ov-panel an-gauge-card"><div className="an-card-head"><h2>Attendance rate</h2></div><svg className="an-gauge" viewBox="0 0 260 166" role="img" aria-label={`${rate}% attendance; ${present} of ${total} employees present`}>{Array.from({length:40},(_,i)=>{const angle=(180+i*180/39)*Math.PI/180,x=130+105*Math.cos(angle),y=127+105*Math.sin(angle),x2=130+87*Math.cos(angle),y2=127+87*Math.sin(angle);return <line key={i} x1={x} y1={y} x2={x2} y2={y2} stroke={i/40*100<rate?'#62c88c':'#e7eaee'} strokeWidth="7" className="an-gauge-tick" style={{animationDelay:i*12+'ms'}}/>})}<text x="130" y="100" textAnchor="middle" fill="#182338" fontSize="36" fontWeight="700">{rate}%</text><text x="130" y="123" textAnchor="middle" fill="#919cad" fontSize="11">{present} of {total} present today</text></svg><Link className="an-detail-link" href="/attendance">Show details <ArrowUpRight size={13}/></Link></section>;
}
function Assistant({session}:{session:Session}){
 const titleId=useId();
 const [question,setQuestion]=useState('');
 const [reply,setReply]=useState<{question:string;text:string}|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');

 async function ask(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();
  const prompt=question.trim();
  if(prompt.length<3||busy)return;
  setBusy(true);
  setError('');
  setReply(null);

  try{
   const result=await api('ai','POST',{question:prompt},session.csrf);
   setReply({question:prompt,text:result.answer??'No response was returned.'});
   setQuestion('');
  }catch(cause){
   setError(cause instanceof Error?cause.message:'Could not get an answer. Try again.');
  }finally{
   setBusy(false);
  }
 }

 return <section className="ov-panel an-assistant" aria-labelledby={titleId}>
  <header className="an-assistant-head">
   <span className="an-assistant-icon"><Sparkles size={19} aria-hidden="true"/></span>
   <h2 id={titleId}>HR Assistant</h2>
   <Link href="/ai">Open chat <ArrowUpRight size={14} aria-hidden="true"/></Link>
  </header>
  <div className="an-assistant-result" aria-live="polite">
   {busy&&<p className="an-assistant-busy"><Loader2 size={15} className="spin" aria-hidden="true"/>Getting an answer…</p>}
   {reply&&<div className="an-ai-answer" tabIndex={0}>
    <p className="an-ai-question">{reply.question}</p>
    <p>{reply.text}</p>
   </div>}
  </div>
  {error&&<p className="an-ai-error" role="alert">{error}</p>}
  <form onSubmit={ask}>
   <input aria-label="Ask HR assistant" value={question} maxLength={1000} readOnly={busy} onChange={event=>setQuestion(event.target.value)} placeholder="Ask about your workforce…"/>
   <button type="submit" aria-label="Send assistant question" disabled={busy||question.trim().length<3}>
    <ArrowRight size={19} aria-hidden="true"/>
   </button>
  </form>
 </section>;
}
const widgetDefinitions=[{id:'weather',name:'Weather',detail:'Local time and current conditions for your company',permission:'dashboard'},{id:'trend',name:'Attendance overview',detail:'Present employees and employment breakdown',permission:'attendance'},{id:'days',name:'Most active day',detail:'Daily present employee counts',permission:'attendance'},{id:'rate',name:'Attendance rate',detail:'Today’s verified attendance snapshot',permission:'attendance'},{id:'leave',name:'Leave requests',detail:'Review current leave requests',permission:'leave'},{id:'assistant',name:'HR Assistant',detail:'Ask about the HR facts available to your role',permission:'ai'},{id:'events',name:'Upcoming events',detail:'Your company calendar at a glance',permission:'calendar'},{id:'shortcuts',name:'Quick actions',detail:'People, attendance, payroll and reports',permission:'dashboard'}];
const initialWidgets=['trend','days','rate','leave','assistant','weather'];
const weatherSearchAliases='weather weth wether wheather forecast climate clock time temperature';
function matchesWidget(widget:(typeof widgetDefinitions)[number],search:string){const terms=search.toLowerCase().trim().split(/\s+/).filter(Boolean);return terms.every(term=>(widget.name+' '+widget.detail+(widget.id==='weather'?' '+weatherSearchAliases:'')).toLowerCase().includes(term));}
export function HROverview({session,data,events,currency,can,greeting}:{session:any;data:Row;events:Row[];currency:string;can:(resource:string,action?:string)=>boolean;greeting:string}){
 const [customizing,setCustomizing]=useState(false),[widgets,setWidgets]=useState<string[]>(initialWidgets),[loaded,setLoaded]=useState(false);
 const [widgetSearch,setWidgetSearch]=useState(''),[widgetFilter,setWidgetFilter]=useState('all');
 const storageKey='tcw-dashboard-widgets-v3:'+String(data.company?.id??session.company?.id??'')+':'+session.user.id;
 useEffect(()=>{try{const current=localStorage.getItem(storageKey);const saved=JSON.parse(current??localStorage.getItem(storageKey.replace('-v3:','-v2:'))??'null');if(Array.isArray(saved)){const valid:string[]=saved.filter(v=>widgetDefinitions.some(w=>w.id===v));setWidgets(current!==null||valid.includes('weather')?valid:[...valid,'weather'])}else setWidgets(initialWidgets)}catch{}setLoaded(true)},[storageKey]);
 useEffect(()=>{if(loaded)try{localStorage.setItem(storageKey,JSON.stringify(widgets))}catch{}},[widgets,storageKey,loaded]);

 const timezone=data.company?.timezone??'Asia/Kolkata',today=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),s=overviewSnapshot(data,today),distribution=overviewDistribution(data,today),attendanceAccess=can('attendance'),leaveAccess=can('leave'),payrollAccess=can('payroll'),payroll=payrollAccess?data.payroll:null;
 const peopleIds=new Set(s.people.map(p=>p.id)),unique=new Map<string,Row>();for(const r of data.attendance??[])if(peopleIds.has(r.employeeId))unique.set(r.employeeId+':'+String(r.date).slice(0,10),r);
 const series=attendanceTrendData([...unique.values()].map(r=>({date:String(r.date),status:String(r.status)})),timezone),show=(id:string)=>widgets.includes(id)&&can(widgetDefinitions.find(w=>w.id===id)?.permission??'dashboard');
 const groups=[{name:'Active',count:s.people.filter(p=>p.status==='ACTIVE').length,color:'blue'},{name:'Probation',count:s.people.filter(p=>p.status==='PROBATION').length,color:'green'},{name:'Other statuses',count:s.people.filter(p=>!['ACTIVE','PROBATION'].includes(p.status)).length,color:'orange'}];
 const upcoming=events.filter(e=>String(e.endDate??e.date).slice(0,10)>=today).sort((a,b)=>String(a.date).localeCompare(String(b.date))).slice(0,3);
 const metrics=[
  {label:'Total employees',value:s.people.length,href:can('employees')?'/employees':null,icon:<Users size={17} aria-hidden="true"/>},
  {label:'Present today',value:attendanceAccess?s.present:'—',href:attendanceAccess?'/attendance':null,icon:<UserCheck size={17} aria-hidden="true"/>},
  {label:'On leave today',value:leaveAccess?s.onLeave:'—',href:leaveAccess?'/leave':null,icon:<CalendarDays size={17} aria-hidden="true"/>},
  {label:'Latest net payroll',value:!payrollAccess?'—':payroll?currencyValue(payroll.totalNet,currency):'Not prepared',href:payrollAccess?'/payroll':null,icon:<Wallet size={17} aria-hidden="true"/>},
 ];
 const shortcuts=[{label:can('employees','CREATE')?'Add employee':'People directory',href:can('employees','CREATE')?'/employees?new=1':'/employees',permission:'employees',icon:<Users size={18}/>},{label:'Attendance',href:'/attendance',permission:'attendance',icon:<CalendarDays size={18}/>},{label:'Payroll',href:'/payroll',permission:'payroll',icon:<Wallet size={18}/>},{label:'Reports',href:'/reports',permission:'reports',icon:<Download size={18}/>}].filter(p=>can(p.permission));
 const [headerSlot,setHeaderSlot]=useState<HTMLElement|null>(null);
 useEffect(()=>{setHeaderSlot(document.getElementById('hr-dashboard-header-slot'))},[]);
 const showWeather=show('weather'),canExport=can('reports','EXPORT');
 const toolbar=<div className="an-toolbar an-dashboard-controls" aria-label="Dashboard Controls" role="group">
  <div className="an-period"><CalendarDays size={17} aria-hidden="true"/><div><small>Last 7 Days</small><span data-ui-verbatim="true">{formatDashboardDate(series.days[0])} – {formatDashboardDate(series.days[6])}</span></div></div>
  <div className="an-actions"><button type="button" onClick={()=>{setWidgetSearch('');setWidgetFilter('all');setCustomizing(true)}} aria-label="Add Widget" title="Add Widget"><LayoutDashboard size={16} aria-hidden="true"/>Add</button></div>
 </div>;
 return <div className="hr-overview analytics-overview">
  {headerSlot?createPortal(toolbar,headerSlot):toolbar}
  <header className="an-page-head">
   <div className="an-page-intro">
    <h1>Dashboard</h1>
    <p>{greeting.charAt(0).toUpperCase()+greeting.slice(1).toLowerCase()}, {String(session.user.name??'').trim().split(/\s+/)[0]}.</p>
   </div>
   {(showWeather||canExport)&&<div className="an-page-tools">
    {showWeather&&<div className="an-page-clock-weather" role="group" aria-label="Clock and Weather"><ClockWeather compact/></div>}
    {canExport&&<div className="an-actions"><Link className="an-export" href="/reports" aria-label="Export" title="Export" data-compact-action=""><CompactActionIcon kind="download"/></Link></div>}
   </div>}
  </header>
  <div className="ov-metrics dashboard-metrics">{metrics.map(m=>{const body=<><div><span>{m.label}</span>{m.icon}</div><strong className={m.value==='Not prepared'?'ov-metric-text':undefined}>{m.value}</strong></>;return m.href?<Link href={m.href} className="ov-metric dashboard-metric" key={m.label}>{body}</Link>:<div className="ov-metric dashboard-metric" key={m.label}>{body}</div>})}</div>
  <div className="an-dashboard-grid"><div className="an-main-column">{show('trend')&&<section className="ov-panel an-trend"><div className="an-card-head"><h2>Attendance overview</h2><span>Last 7 days</span></div><div className="an-trend-top"><div className="an-trend-stat"><strong>{s.present}</strong><span className="an-positive">{s.attendanceRate}% <small>present today</small></span><Link href="/attendance">View attendance <ArrowUpRight size={12}/></Link></div><Trend series={series}/></div><div className="an-employment"><h3>Employment snapshot</h3><div>{groups.map(g=><div className={g.color} key={g.name}><span><Users size={13}/><strong>{g.count}</strong></span><small>{g.name}</small><i style={{width:(g.count/Math.max(1,s.people.length)*100)+'%'}}/></div>)}</div></div></section>}{show('leave')&&<section className="ov-panel an-leave"><div className="an-card-head"><h2>Leave requests <span className="an-count">{s.pending.length}</span></h2><Link href="/leave">View all <ArrowUpRight size={13}/></Link></div><div className="an-leave-scroll"><table><thead><tr><th>Employee</th><th>Dates</th><th>Days</th><th>Status</th><th scope="col" className="an-leave-actions">Actions</th></tr></thead><tbody>{s.pending.slice(0,6).map(r=>{const e=s.people.find(p=>p.id===r.employeeId),name=e?e.firstName+' '+e.lastName:'Employee';return <tr key={r.id}><td><div><Avatar name={name} src={e?.photo}/><strong>{name}</strong></div></td><td>{displayDate(r.startDate)}<small>to {displayDate(r.endDate)}</small></td><td>{r.days??'—'}</td><td><span className="an-pending">Pending</span></td><td className="an-leave-actions"><Link href="/leave">Review<ArrowUpRight size={14} aria-hidden="true"/></Link></td></tr>})}{!s.pending.length&&<tr><td colSpan={5}><div className="an-empty"><Check size={19}/><strong>You’re all caught up</strong></div></td></tr>}</tbody></table></div></section>}{show('events')&&<section className="ov-panel"><div className="an-card-head"><h2>Upcoming events</h2><Link href="/calendar">Open calendar <ArrowUpRight size={13}/></Link></div>{upcoming.length?upcoming.map(e=><Link className="an-event" href="/calendar" key={e.id}><CalendarDays size={18}/><div><strong>{e.title}</strong><small>{displayDate(e.date)} · {readable(String(e.kind??'EVENT').toLowerCase())}</small></div><ArrowUpRight size={14}/></Link>):<p className="an-empty-copy">No upcoming events.</p>}</section>}{show('shortcuts')&&<section className="ov-panel"><div className="an-card-head"><h2>Quick actions</h2></div><div className="ov-shortcut-grid">{shortcuts.map(p=><Link href={p.href} key={p.label}>{p.icon}<span>{p.label}</span><ArrowUpRight size={13}/></Link>)}</div></section>}{!['trend','leave','events','shortcuts'].some(show)&&<section className="ov-panel an-empty"><LayoutDashboard size={24}/><strong>Your dashboard, your way</strong></section>}</div><aside className="an-side-column">{show('days')&&<ActiveDays series={series}/>} {show('rate')&&<AttendanceGauge rate={s.attendanceRate} present={s.present} total={s.people.length}/>} {show('assistant')&&<Assistant session={session}/>} {attendanceAccess&&<details className="ov-panel an-status-details"><summary>Full workforce breakdown</summary>{Object.entries(distribution).map(([key,value])=><div key={key}><span>{readable(key)}</span><strong>{value}</strong></div>)}</details>}</aside></div>{customizing&&<Modal title="Add widget" className="widget-gallery-dialog" wide onClose={()=>setCustomizing(false)}><div className="widget-gallery-tools"><label><Search size={18}/><input autoFocus aria-label="Search widgets" placeholder="Search widget here…" value={widgetSearch} type="search" onChange={e=>{setWidgetSearch(e.target.value);if(widgetFilter!=='all')setWidgetFilter('all')}}/></label><select aria-label="Filter widgets" value={widgetFilter} onChange={e=>setWidgetFilter(e.target.value)}><option value="all">All widgets</option><option value="added">Added widgets</option><option value="available">Available widgets</option></select></div><div className="widget-gallery-grid">{widgetDefinitions.filter(w=>can(w.permission)&&matchesWidget(w,widgetSearch)&&(widgetFilter==='all'||(widgetFilter==='added'?widgets.includes(w.id):!widgets.includes(w.id)))).map((w,i)=>{const added=widgets.includes(w.id);return <article className={'widget-gallery-card widget-preview-'+w.id} key={w.id} style={{'--widget-order':Math.min(i,5)} as React.CSSProperties}><div className="widget-gallery-preview" inert aria-hidden="true">{w.id==='weather'?<div className="widget-mini-panel"><CloudSun size={30}/><strong>Company Weather</strong><span>Current Conditions</span></div>:w.id==='trend'?<div className="widget-mini-panel"><small>Attendance overview</small><strong>{s.present}<span> present today</span></strong><Trend series={series}/></div>:w.id==='days'?<div className="widget-mini-panel"><small>Daily attendance</small><div className="widget-mini-bars">{series.values.map((v,index)=><span key={index}><i style={{height:Math.max(2,v/series.max*64)+'px'}}/><small>{new Date(series.days[index]+'T00:00:00Z').toLocaleDateString('en',{weekday:'narrow',timeZone:'UTC'})}</small></span>)}</div></div>:w.id==='rate'?<div className="widget-mini-panel widget-mini-rate"><small>Attendance rate</small><strong>{s.attendanceRate}%</strong><span>{s.present} of {s.people.length} employees present</span><div><i style={{width:s.attendanceRate+'%'}}/></div></div>:w.id==='leave'?<div className="widget-mini-panel"><small>Leave requests</small><strong>{s.pending.length}<span> awaiting review</span></strong><div className="widget-preview-icons"><Users/><CalendarDays/><Check/></div></div>:w.id==='assistant'?<div className="widget-mini-panel widget-mini-assistant"><Sparkles size={30}/><strong>Your HR assistant</strong><span>Ask about your workforce</span></div>:w.id==='events'?<div className="widget-mini-panel"><CalendarDays size={28}/><strong>{upcoming.length}<span> upcoming events</span></strong><span>Your company calendar</span></div>:<div className="widget-mini-panel"><small>Everyday tools</small><div className="widget-preview-icons"><Users/><CalendarDays/><Wallet/><Download/></div><span>One place for your daily work</span></div>}</div><div className="widget-gallery-copy"><h3><LayoutDashboard size={18}/>{w.name}</h3><p>{w.detail}</p><button type="button" className={added?'is-added':''} aria-label={(added?'Remove ':'Add ')+w.name} aria-pressed={added} onClick={()=>setWidgets(current=>current.includes(w.id)?current.filter(v=>v!==w.id):[...current,w.id])}>{added?<Check size={15}/>:<Plus size={15}/>} {added?'Added · Remove':'Add widget'}</button></div></article>})}</div>{!widgetDefinitions.some(w=>can(w.permission)&&matchesWidget(w,widgetSearch)&&(widgetFilter==='all'||(widgetFilter==='added'?widgets.includes(w.id):!widgets.includes(w.id))))&&<div className="widget-gallery-empty"><Search size={26}/><strong>No widgets found</strong><p>Try another search or choose All widgets.</p></div>}<footer className="widget-gallery-footer"><button type="button" onClick={()=>setWidgets(initialWidgets)}>Reset layout</button><button type="button" onClick={()=>setCustomizing(false)}>Done</button></footer></Modal>}</div>;
}
