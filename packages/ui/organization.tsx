'use client';
import React,{useEffect,useState} from 'react';
import Link from 'next/link';
import {useRouter,useSearchParams} from 'next/navigation';
import {Building2,Layers,Briefcase,Users,Network,Wallet,MapPin,Plus,Search,LayoutGrid,List,PenLine,Trash2,ArrowUpDown,ChevronLeft,ChevronRight,X} from 'lucide-react';
import {modules,type Row,type Field} from './config';
import {useApp,useData,Modal,RecordForm,Confirm,Loading,Failure,Empty,Table} from './core';
import {OrganizationChart} from './organization-chart';
import './organization.css';

const sections=[
 {key:'departments',label:'Departments',icon:Layers},
 {key:'branches',label:'Branches',icon:Building2},
 {key:'designations',label:'Designations',icon:Briefcase},
 {key:'teams',label:'Teams',icon:Users},
 {key:'locations',label:'Locations',icon:MapPin},
 {key:'cost-centers',label:'Cost centers',icon:Wallet},
 {key:'reporting-chart',label:'Reporting chart',icon:Network},
];

export function Organization(){
 const {session}=useApp();const params=useSearchParams(),router=useRouter();
 const tab=sections.some(s=>s.key===params.get('tab'))?params.get('tab')!:'departments';
 const active=sections.find(s=>s.key===tab)!;
 function select(key:string){const query=new URLSearchParams(params.toString());query.set('tab',key);router.replace('/organization?'+query.toString(),{scroll:false})}
 return <div className="org-workspace">
  <header className="org-hero"><div className="org-hero-copy"><h1>Organization</h1><span className="org-company"><span className="org-company-dot"/>{session.company?.name??'Your company'}</span></div><div className="org-hero-art" aria-hidden="true"><Building2 size={42}/><div><Layers size={22}/><Users size={22}/><Network size={22}/></div></div></header>
  <nav className="org-navigation" aria-label="Organization sections">{sections.map(s=><button type="button" key={s.key} className={s.key===tab?'active':''} aria-current={s.key===tab?'page':undefined} onClick={()=>select(s.key)}><s.icon size={18}/><span>{s.label}</span></button>)}</nav>
  {tab==='reporting-chart'?<OrganizationChart/>:<OrganizationRecords key={tab} name={tab} icon={active.icon}/>}
 </div>;
}

function useDirectoryPreference<T extends string>(key:string,options:readonly T[],fallback:T|''){
 const [saved,setSaved]=useState<{key:string;value:T}|null>(null);
 useEffect(()=>{
  if(!key)return;
  try{const value=localStorage.getItem(key);if(options.includes(value as T))setSaved({key,value:value as T});}catch{}
 },[key,options]);
 const setValue=(value:T)=>{
  if(!options.includes(value))return;
  setSaved({key,value});
  if(key)try{localStorage.setItem(key,value)}catch{}
 };
 return [saved?.key===key?saved.value:fallback,setValue] as const;
}
const directoryViews=['cards','list'] as const;
const orgSorts=['recent','name'] as const;

function OrganizationRecords({name,icon:Icon}:{name:string;icon:typeof Building2}){
 const {can,mutate,session}=useApp(),cfg=modules[name];
 const preferenceKey=session.company?.id&&session.user.id?`tcw:hr:directory:v1:${session.company.id}:${session.user.id}:${name}:`:'';
 const [search,setSearch]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(1);
 const [view,setView]=useDirectoryPreference(preferenceKey&&preferenceKey+'view',directoryViews,name==='departments'?'list':'cards');
 const [sort,setSort]=useDirectoryPreference(preferenceKey&&preferenceKey+'sort',orgSorts,'');
 const [editing,setEditing]=useState<Row|null>(null),[deleting,setDeleting]=useState<Row|null>(null),[members,setMembers]=useState<Row|null>(null);
 useEffect(()=>{const timer=setTimeout(()=>{setQuery(search.trim());setPage(1)},250);return()=>clearTimeout(timer)},[search]);
 const data=useData(`${name}?page=${page}&pageSize=24&q=${encodeURIComponent(query)}&sort=${sort||'recent'}`);
 const rows:Row[]=data.data?.items??[],total=Number(data.data?.total??0),pages=Math.max(1,Math.ceil(total/24));
 // A live deletion may remove the last row on the current page.
 useEffect(()=>{if(data.data&&page>pages)setPage(pages)},[data.data,page,pages]);
 const fields:Field[]=cfg.fields.map(f=>({...f,hint:f.key==='code'?'Use a unique code within this company.':f.hint}));
 if(!fields.some(f=>f.key==='description'))fields.push({key:'description',label:'Description',type:'textarea'});
 const showActions=can('organization','EDIT')||can('organization','DELETE')||(name==='teams'&&can('employees'));
 const actions=(row:Row)=><div className="org-row-actions">{name==='teams'&&can('employees')&&<button type="button" className="btn secondary small" onClick={()=>setMembers(row)}><Users size={15}/>Members ({row.memberCount??0})</button>}{can('organization','EDIT')&&<button type="button" className="org-action" aria-label={'Edit '+row.name} onClick={()=>setEditing(row)}><PenLine size={16}/></button>}{can('organization','DELETE')&&<button type="button" className="org-action org-delete" aria-label={'Delete '+row.name} onClick={()=>setDeleting(row)}><Trash2 size={16} aria-hidden="true"/></button>}</div>;
 return <section className="org-records org-records-refined" data-directory={name} aria-label={cfg.title}>
  <div className="org-section-head"><div><h2><Icon size={22} aria-hidden="true"/>{cfg.title}</h2></div>{can('organization','CREATE')&&<button type="button" className="btn primary" onClick={()=>setEditing({})}><Plus size={17}/>Add {cfg.singular}</button>}</div>
  <div className="org-tools"><label className="org-search"><Search size={18} aria-hidden="true"/><input type="search" aria-label={'Search '+cfg.title.toLowerCase()} placeholder={'Search '+cfg.title.toLowerCase()+'…'} value={search} onChange={e=>setSearch(e.target.value)}/>{search&&<button type="button" aria-label="Clear organization search" onClick={()=>setSearch('')}><X size={16} aria-hidden="true"/></button>}</label><label className="org-sort"><ArrowUpDown size={16}/><select aria-label="Sort organization records" value={sort} onChange={e=>{setSort(e.target.value as 'recent'|'name');setPage(1)}}><option value="" disabled>Sort By</option><option value="recent">Newest First</option><option value="name">Name A–Z</option></select></label><div className="org-view" role="group" aria-label="Directory View"><button type="button" aria-label="Card view" aria-pressed={view==='cards'} onClick={()=>setView('cards')}><LayoutGrid size={18}/></button><button type="button" aria-label="List view" aria-pressed={view==='list'} onClick={()=>setView('list')}><List size={18}/></button></div></div>
  <div className="org-results" aria-live="polite"><span>{data.isLoading?'Loading records…':data.error?'Records unavailable':`${total} ${query?'matching ':''}${total===1?cfg.singular:cfg.title.toLowerCase()}`}</span>{query&&<small>Results for “{query}”</small>}</div>
  {data.isLoading?<Loading/>:data.error?<Failure error={data.error} retry={()=>data.refetch()}/>:!rows.length?<Empty title={query?'No matching records':'No '+cfg.title.toLowerCase()+' yet'}/>:view==='list'?<div className="org-list"><Table pagination={false} rows={rows} columns={cfg.columns} ariaLabel={cfg.title} cell={(row,key)=>key==='name'?<strong className="org-record-name" data-ui-verbatim="true">{String(row.name??'—')}</strong>:key==='code'&&row.code?<code className="org-record-code" data-ui-verbatim="true">{String(row.code)}</code>:undefined} actions={showActions?actions:undefined}/></div>:<div className="org-card-grid">{rows.map(row=><article className="org-card" key={row.id}><div className="org-card-top"><span className="org-record-icon"><Icon size={22}/></span><span className="org-code">{row.code}</span></div><h3>{row.name}</h3>{name==='branches'&&<p className="org-address"><MapPin size={14}/><span>{[row.location,row.addressLine,row.city,row.state,row.pincode].filter(Boolean).join(', ')||'Address not added'}</span></p>}{row.description&&<p className="org-card-description">{row.description}</p>}<footer><span>{row.createdAt?'Added '+new Date(row.createdAt).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}):''}</span>{showActions&&actions(row)}</footer></article>)}</div>}
  {!data.isLoading&&!data.error&&pages>1&&<div className="org-pagination"><span>{(page-1)*24+1}–{Math.min(page*24,total)} of {total}</span><div><button type="button" className="btn secondary small" disabled={page<=1||data.isFetching} aria-label="Previous organization page" onClick={()=>setPage(p=>p-1)}><ChevronLeft size={16}/></button><span>Page {page} of {pages}</span><button type="button" className="btn secondary small" disabled={page>=pages||data.isFetching} aria-label="Next organization page" onClick={()=>setPage(p=>p+1)}><ChevronRight size={16}/></button></div></div>}
  {editing&&<Modal title={(editing.id?'Edit ':'Add ')+cfg.singular} onClose={()=>setEditing(null)} wide={name==='branches'}><RecordForm fields={fields} initial={editing} submit={editing.id?'Save changes':'Create '+cfg.singular} formClassName="org-record-form" onCancel={()=>setEditing(null)} onSave={async values=>{await mutate(name+(editing.id?'/'+editing.id:''),editing.id?'PATCH':'POST',values);setEditing(null)}}/></Modal>}
  {members&&<TeamMembers team={members} onClose={()=>setMembers(null)}/>}
  {deleting&&<Confirm title={'Delete '+cfg.singular+'?'} description={`Delete “${deleting.name}”? This is permanent. Records referenced elsewhere cannot be deleted.`} onClose={()=>setDeleting(null)} onConfirm={async()=>{await mutate(name+'/'+deleting.id,'DELETE')}}/>}
 </section>;
}

function TeamMembers({team,onClose}:{team:Row;onClose:()=>void}){
 const[page,setPage]=useState(1),q=useData(`employees?teamId=${team.id}&pageSize=24&page=${page}&sort=name`),{can}=useApp();
 return <Modal title={team.name+' · Team members'} onClose={onClose} wide><div className="modal-body org-team-members">{q.isLoading?<Loading/>:q.error?<Failure error={q.error}/>:<><strong>{q.data?.total??0} assigned employees</strong>{q.data?.items?.length?<Table pagination={false} columns={['employeeCode','firstName','lastName','designation','status']} rows={q.data.items}/>:<Empty title="No employees assigned" description="Choose this team when creating or editing an employee."/>}<div className="org-pagination"><button className="btn secondary small" disabled={page===1} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page}</span><button className="btn secondary small" disabled={page*24>=Number(q.data?.total??0)} onClick={()=>setPage(p=>p+1)}>Next</button></div></>}{can('employees')&&<Link className="btn primary" href={'/employees?teamId='+team.id} onClick={onClose}>Open team in People</Link>}</div></Modal>;
}
