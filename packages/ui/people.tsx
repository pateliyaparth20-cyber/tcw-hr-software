'use client';
import React,{useEffect,useState} from 'react';
import Link from 'next/link';
import {useSearchParams} from 'next/navigation';
import {Users,UserCheck,Building2,CalendarDays,Plus,Search,LayoutGrid,List,ChevronLeft,ChevronRight,Pencil,Trash2,Smartphone,Mail,MapPin,Clock3,ArrowUpRight,Upload,ShieldCheck,Wallet,X,Eye,ClipboardCheck} from 'lucide-react';
import {modules,type Row} from './config';
import {useApp,useData,Modal,RecordForm,Confirm,Loading,Failure,Empty,Badge,Avatar,currencyValue,displayDate} from './core';
import {EmployeeImportModal,EmployeeTasksModal} from './hr-operations';
import {EmployeeAppAccessModal} from './modules';
import './people.css';
import './employee-editor.css';
import {ProfilePhotoEditor} from './profile-photo-editor';

const sections=[
 {id:'employee-identity',short:'Identity',title:'Identity & contact',keys:['photo','employeeCode','firstName','lastName','email','phone']},
 {id:'employee-employment',short:'Employment',title:'Employment & reporting',keys:['departmentId','teamId','branchId','designation','shiftId','managerId','employmentType','joiningDate','status','personal.workLocation','personal.shiftName','personal.probationEnd','personal.confirmationDate']},
 {id:'employee-personal',short:'Personal',title:'Personal & emergency',keys:['personal.gender','personal.dob','personal.bloodGroup','personal.maritalStatus','personal.nationality','personal.address','personal.city','personal.state','personal.pincode','personal.emergencyContact','personal.emergencyPhone']},
 {id:'employee-payroll',short:'Payroll',title:'Salary & bank',keys:['monthlySalary','personal.bankName','personal.accountHolder','personal.accountNumber','personal.ifsc','personal.bankBranch']},
 {id:'employee-compliance',short:'Compliance',title:'Compliance identifiers',keys:['personal.aadhaar','personal.pan','personal.uan','personal.pfNumber','personal.esicNumber']},
 {id:'employee-notes',short:'Notes',title:'Skills & HR notes',keys:['personal.qualification','personal.experience','personal.skills','personal.notes']}
];
const sensitive=new Set(['monthlySalary','personal.bankName','personal.accountHolder','personal.accountNumber','personal.ifsc','personal.bankBranch']);
const fullName=(p:Row)=>[p.firstName,p.lastName].filter(Boolean).join(' ');
const human=(value:any)=>String(value??'').toLowerCase().replaceAll('_',' ').replace(/\b\w/g,c=>c.toUpperCase());

export function PeopleDirectory(){
 const {session,can,mutate,currency}=useApp(),params=useSearchParams();
 const restricted=['EMPLOYEE','MANAGER','TEAM_LEADER'].includes(session.user.role);
 const canCreate=can('employees','CREATE')&&!restricted,canEdit=can('employees','EDIT')&&!restricted,canDelete=can('employees','DELETE')&&!restricted;
 const canImport=can('employees','IMPORT')&&!restricted&&(canCreate||canEdit);
 const [search,setSearch]=useState(params.get('search')??''),[query,setQuery]=useState(search),[status,setStatus]=useState(''),[department,setDepartment]=useState(''),[branch,setBranch]=useState(''),[shift,setShift]=useState(''),[team,setTeam]=useState(params.get('teamId')??''),[sort,setSort]=useState('recent'),[page,setPage]=useState(1),[view,setView]=useState<'list'|'cards'>('list');
 const [editing,setEditing]=useState<Row|null>(null),[profile,setProfile]=useState<Row|null>(null),[tasks,setTasks]=useState<Row|null>(null),[deleting,setDeleting]=useState<Row|null>(null),[importing,setImporting]=useState(false),[access,setAccess]=useState<Row|null>(null);
 useEffect(()=>{if(params.get('new')==='1'&&canCreate)setEditing({})},[params,canCreate]);
 useEffect(()=>{const employee=params.get('employee');if(employee&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(employee))setProfile({id:employee});},[params]);
 useEffect(()=>{setSearch(params.get('search')??'');setTeam(params.get('teamId')??'');setPage(1)},[params]);
 useEffect(()=>{const timer=setTimeout(()=>{setQuery(search.trim());setPage(1)},250);return()=>clearTimeout(timer)},[search]);
 const filters=new URLSearchParams({q:query,status,departmentId:department,branchId:branch,shiftId:shift,teamId:team,sort,page:String(page),pageSize:'24',includeSummary:'true'});
 const data=useData('employees?'+filters),reportAccess=useData('reports/access',can('employees','EXPORT')&&can('reports','EXPORT'));
 const teams=useData('teams?pageSize=500',can('organization'));
 const rows:Row[]=data.data?.items??[],total=Number(data.data?.total??0),summary=data.data?.summary,facets=data.data?.filters??{},pages=Math.max(1,Math.ceil(total/24));
 useEffect(()=>{if(data.data&&page>pages)setPage(pages)},[data.data,page,pages]);
 const filtered=!!(search||status||department||branch||shift||team);
 function clear(){setSearch('');setQuery('');setStatus('');setDepartment('');setBranch('');setShift('');setTeam('');setPage(1)}
 const add=canCreate?<button type="button" className="btn primary" onClick={()=>setEditing(team?{teamId:team}:{})}><Plus size={18}/>Add Employee</button>:undefined;
 const actions=(p:Row)=><div className="pd-actions">{can('users','MANAGE')&&!restricted&&<button type="button" aria-label={'Employee App Access for '+fullName(p)} title="Employee App access" onClick={()=>setAccess(p)}><Smartphone size={16}/></button>}{canEdit&&<button type="button" aria-label="Edit employee" title={'Edit '+fullName(p)} onClick={()=>setEditing(p)}><Pencil size={16}/></button>}{canDelete&&<button type="button" className="pd-delete" aria-label="Delete employee" title={'Delete '+fullName(p)} onClick={()=>setDeleting(p)}><Trash2 size={16}/></button>}</div>;
 const person=(p:Row)=><div className="pd-person"><Avatar name={fullName(p)} src={p.photo}/><button type="button" className="pd-person-link" onClick={()=>setProfile(p)} aria-label={'View profile of '+fullName(p)}><strong>{fullName(p)}</strong><span>{p.employeeCode}</span></button></div>;
 const change=(fn:(v:string)=>void)=>(e:React.ChangeEvent<HTMLSelectElement>)=>{fn(e.target.value);setPage(1)};
 return <div className="people-workspace">
  <header className="pd-hero"><div><h1>People</h1><span className="pd-company"><Building2 size={14}/>{session.company?.name??'Your company'}</span></div><div className="pd-hero-actions">{add}</div></header>
  <section className="dashboard-metrics" aria-label="People overview">
   {[
    {label:'Total people',value:summary?.total,icon:Users},
    {label:'Active employees',value:summary?.active,icon:UserCheck},
    {label:'Departments',value:summary?.departments,icon:Building2},
    {label:'Joining this month',value:summary?.joining,icon:CalendarDays},
   ].map(metric=><article className="dashboard-metric" key={metric.label}>
    <div><span>{metric.label}</span><metric.icon size={19} aria-hidden="true"/></div>
    <strong>{data.error?'—':metric.value??'—'}</strong>
   </article>)}
  </section>
  <section className="pd-directory" aria-labelledby="pd-title"><div className="pd-directory-heading"><div><h2 id="pd-title">Employee Directory</h2></div><div className="pd-directory-tools">{canImport&&<button type="button" className="btn secondary small" onClick={()=>setImporting(true)}><Upload size={16}/>Import employees</button>}{can('employees','EXPORT')&&can('reports','EXPORT')&&(reportAccess.data?.available?<Link className="btn secondary small" href="/reports"><ArrowUpRight size={16}/>Export reports</Link>:<span className="pd-maintenance" title="Reports are currently under maintenance"><ShieldCheck size={14}/>{reportAccess.isLoading?'Checking reports…':reportAccess.error?'Reports unavailable':'Reports under maintenance'}</span>)}</div></div>
   <div className="pd-toolbar"><label className="pd-search"><Search size={18}/><input name="people-directory-search" aria-label="Search people directory" placeholder="Search name, employee ID or email…" autoComplete="off" value={search} onChange={e=>setSearch(e.target.value)}/>{search&&<button type="button" aria-label="Clear people search" onClick={()=>setSearch('')}><X size={16}/></button>}</label><select aria-label="Sort people" value={sort} onChange={change(setSort)}><option value="recent">Recently added</option><option value="name">Name A–Z</option><option value="joined">Latest joining date</option></select><div className="pd-view" aria-label="Directory view"><button type="button" aria-label="List view" aria-pressed={view==='list'} onClick={()=>setView('list')}><List size={18}/></button><button type="button" aria-label="Card view" aria-pressed={view==='cards'} onClick={()=>setView('cards')}><LayoutGrid size={18}/></button></div></div>
   <div className="pd-filters"><select aria-label="Filter by status" value={status} onChange={change(setStatus)}><option value="">All statuses</option>{['ACTIVE','PROBATION','NOTICE','INACTIVE'].map(s=><option value={s} key={s}>{human(s)}</option>)}</select>{[['Department',department,setDepartment,facets.departments],['Branch',branch,setBranch,facets.branches],['Shift',shift,setShift,facets.shifts],['Team',team,setTeam,teams.data?.items]].map(([label,value,setter,items])=><select key={String(label)} aria-label={'Filter by '+String(label).toLowerCase()} value={String(value)} onChange={change(setter as (v:string)=>void)}><option value="">All {String(label)==='Branch'?'branches':String(label).toLowerCase()+'s'}</option>{((items??[]) as Row[]).map(r=><option value={r.id} key={r.id}>{r.name}</option>)}</select>)}{filtered&&<button type="button" className="pd-clear" onClick={clear}>Clear filters <X size={14}/></button>}</div>
   <div className="pd-results" aria-live="polite"><span>{data.isLoading?'Loading people…':data.error?'People unavailable':`${total} ${filtered?'matching ':''}${total===1?'employee':'employees'}`}</span></div>
   {data.isLoading?<Loading/>:data.error?<Failure error={data.error} retry={()=>data.refetch()}/>:!rows.length?<Empty title={filtered?'No matching people':'No employees yet'} action={filtered?<button type="button" className="btn secondary" onClick={clear}>Clear filters</button>:add}/>:view==='cards'?<div className="pd-card-grid">{rows.map(p=><article className="pd-card" key={p.id}><div className="pd-card-top">{person(p)}<Badge value={p.status}/></div><h3>{p.designation||'Designation not assigned'}</h3><p><Building2 size={14}/>{p.departmentName||'Department not assigned'}</p><p><MapPin size={14}/>{p.branchName||'Branch not assigned'}</p><p><Clock3 size={14}/>{p.shiftName||'Shift not assigned'}</p><p><Mail size={14}/><span>{p.email}</span></p><footer><button type="button" className="pd-open" onClick={()=>setProfile(p)}>View profile <ArrowUpRight size={14}/></button>{actions(p)}</footer></article>)}</div>:<div className="pd-list"><table><thead><tr><th>Employee</th><th>Role & department</th><th>Location & shift</th><th>Status</th><th>Actions</th></tr></thead><tbody>{rows.map(p=><tr key={p.id}><td>{person(p)}<span className="pd-email">{p.email}</span></td><td data-label="Role & department"><strong>{p.designation||'Not assigned'}</strong><span>{p.departmentName||'Department not assigned'}</span></td><td data-label="Location & shift"><span>{p.branchName||'Branch not assigned'}</span><small><Clock3 size={12}/>{p.shiftName||'Shift not assigned'}</small></td><td data-label="Status"><Badge value={p.status}/></td><td data-label="Actions"><button type="button" className="pd-mobile-profile" onClick={()=>setProfile(p)}><Eye size={15}/>Profile</button>{actions(p)}</td></tr>)}</tbody></table></div>}
   {!data.isLoading&&!data.error&&total>0&&<footer className="pd-pagination"><span>Showing {(page-1)*24+1}–{Math.min(page*24,total)} of {total} people</span><div><button type="button" aria-label="Previous people page" disabled={page<=1||data.isFetching} onClick={()=>setPage(p=>p-1)}><ChevronLeft size={18}/></button><span>Page {page} of {pages}</span><button type="button" aria-label="Next people page" disabled={page>=pages||data.isFetching} onClick={()=>setPage(p=>p+1)}><ChevronRight size={18}/></button></div></footer>}
  </section>
  <div className="pd-footnote"><ShieldCheck size={16}/><span>Employee records and actions follow your workspace permissions.</span>{can('organization')&&<Link href="/organization">Manage organization <ArrowUpRight size={14}/></Link>}</div>
  {editing&&<EmployeeEditor employee={editing} onClose={()=>setEditing(null)}/>}
  {profile&&<EmployeeProfile employee={profile} onClose={()=>setProfile(null)} onEdit={canEdit?p=>{setProfile(null);setEditing(p)}:undefined}  onAccess={can('users','MANAGE')&&!restricted?p=>{setProfile(null);setAccess(p)}:undefined} onTasks={!restricted?p=>{setProfile(null);setTasks(p)}:undefined}/>}
  {deleting&&<Confirm title="Delete employee permanently?" description={`Delete ${fullName(deleting)} (${deleting.employeeCode})? This deactivates the employee, removes linked login accounts and deletes operational attendance, leave, goals, expenses, travel, checklist and document records. Assigned assets become available. Raw punches and historical payroll are retained. Operational deletions cannot be undone.`} onClose={()=>setDeleting(null)} onConfirm={()=>mutate('employees/'+deleting.id,'DELETE')}/>}
  {tasks&&<EmployeeTasksModal employee={tasks} onClose={()=>setTasks(null)}/>}
  {importing&&<EmployeeImportModal onClose={()=>setImporting(false)}/>}{access&&<EmployeeAppAccessModal employee={access} onClose={()=>setAccess(null)}/>}
 </div>;
}

const masterKeys:Record<string,string>={departmentId:'departments',teamId:'teams',branchId:'branches',designation:'designations',shiftId:'shifts',managerId:'managers','personal.workLocation':'locations'};
const assignmentLabels:Record<string,string>={departmentId:'departmentName',teamId:'teamName',branchId:'branchName',shiftId:'shiftName',managerId:'managerName'};

function EmployeeEditor({employee,onClose}:{employee:Row;onClose:()=>void}){
 const data=useData(employee.id?'employees/'+employee.id:'',!!employee.id);
 const masters=useData('employees/form-options');
 const [busy,setBusy]=useState(false);
 const close=()=>{if(!busy)onClose()};
 const row=employee.id?data.data:employee;
 return <Modal title={employee.id?'Edit employee':'Add employee'} onClose={close} wide className="employee-editor-modal">
   {masters.isLoading||(employee.id&&data.isLoading)?<Loading/>:masters.error?<Failure error={masters.error} retry={()=>masters.refetch()}/>:employee.id&&data.error?<Failure error={data.error} retry={()=>data.refetch()}/>:row&&masters.data&&<EmployeeRecordForm row={row} masters={masters.data} onClose={onClose} onBusy={setBusy}/>}
 </Modal>;
}
function EmployeeRecordForm({row,masters,onClose,onBusy}:{row:Row;masters:Row;onClose:()=>void;onBusy:(busy:boolean)=>void}){
 const {can,mutate,notify,session}=useApp(),[snapshot]=useState(row);
 const fields=modules.employees.fields.filter(f=>can('payroll')||!sensitive.has(f.key)).map(f=>{
   const key=masterKeys[f.key];if(!key)return f.key==='employmentType'?{...f,default:'FULL_TIME'}:f.key==='status'?{...f,default:'ACTIVE'}:f.key==='personal.shiftName'?{...f,label:'Shift / roster note',hint:'Optional note. The assigned shift above controls attendance.'}:f;
   const options:Row[]=masters[key]??[];
   const unique=new Map<string,string>();
   for(const option of options){
     if(f.key==='managerId'&&option.id===snapshot.id)continue;
     unique.set(String(f.sourceValue==='name'?option.name:option.id),String(option.name));
   }
   return {...f,...(f.key==='branchId'?{label:'Branch'}:{}),choices:Array.from(unique,([value,label])=>({value,label})),currentLabel:snapshot[assignmentLabels[f.key]]?String(snapshot[assignmentLabels[f.key]])+' (current)':undefined};
 });
 const availableSections=sections.filter(section=>section.keys.some(k=>fields.some(f=>f.key===k)));
 const hasMissingMasters=['departments','designations','shifts'].some(key=>!(masters[key]?.length));
 const jump=(id:string)=>{
   const section=document.getElementById(id);
   section?.scrollIntoView({block:'start'});
   section?.querySelector<HTMLElement>('input:not([type=file]),select,textarea')?.focus({preventScroll:true});
 };
 return <div className="employee-editor-shell">
  <div className="employee-editor-intro"><span><UserCheck size={21} aria-hidden="true"/></span><div><strong>{snapshot.id?`${fullName(snapshot)} · ${snapshot.employeeCode}`:session.company?.name??'Employee record'}</strong><p>{snapshot.id?'Update this record without changing employee app access.':'Enter the required details first. Depending on account availability, creating the employee queues a welcome email with sign-in details.'}</p></div></div>
  <nav className="employee-editor-links" aria-label="Employee form sections">{availableSections.map(section=><button type="button" key={section.id} onClick={()=>jump(section.id)}>{section.short}</button>)}</nav>
  <p className="employee-editor-hint"><Building2 size={15} aria-hidden="true"/>{hasMissingMasters?'Set up departments, designations and shifts before creating an employee.':'Assignment choices come from your company’s central settings.'}{can('organization')&&<Link href="/organization" target="_blank" rel="noopener noreferrer">Manage organization</Link>}</p>
  <RecordForm fields={fields} initial={snapshot} renderControl={(field,value,setValue)=>field.key==='photo'?<ProfilePhotoEditor inputLabel="Choose employee photo" name={fullName(snapshot)||'Employee'} notify={notify} value={value} pending={value!==(snapshot.photo??'')} onChange={value=>setValue(value??'')}/>:undefined} sections={availableSections} formClassName="pd-employee-form employee-editor-fields" submit={snapshot.id?'Save changes':'Create employee'} onCancel={onClose} onBusyChange={onBusy} onSave={async body=>{const saved=await mutate('employees'+(snapshot.id?'/'+snapshot.id:''),snapshot.id?'PATCH':'POST',{...body,...(snapshot.id?{expectedUpdatedAt:snapshot.updatedAt}:{})});if(saved?.appAccessNote)notify(saved.appAccessNote);onClose()}}/>
 </div>;
}

function EmployeeProfile({employee,onClose,onEdit,onAccess,onTasks}:{employee:Row;onClose:()=>void;onEdit?:(p:Row)=>void;onAccess?:(p:Row)=>void;onTasks?:(p:Row)=>void}){
 const {can,currency}=useApp(),data=useData('employees/'+employee.id),[tab,setTab]=useState('overview');
 const p=data.data??employee,personal=p.personal??{};
 const tabs=[['overview','Overview'],['personal','Personal & emergency'],...(can('payroll')?[['salary','Salary & bank']]:[]),['compliance','Compliance'],['notes','Skills & notes']];
 const facts=(items:[string,any][])=> <dl className="pd-profile-facts">{items.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value===undefined||value===null||value===''?'Not added':value}</dd></div>)}</dl>;
 return <Modal title="Employee profile" onClose={onClose} wide className="pd-profile-modal"><div className="pd-profile">
  {data.isLoading?<Loading/>:data.error?<Failure error={data.error} retry={()=>data.refetch()}/>:<>
   <header className="pd-profile-head"><Avatar large name={fullName(p)} src={p.photo}/><div><span>{p.employeeCode}</span><h2>{fullName(p)}</h2><p>{p.designation||'Designation not assigned'} · {p.departmentName||'Department not assigned'}</p><Badge value={p.status}/></div></header>
   <div className="pd-profile-actions">{onEdit&&<button type="button" className="btn primary small" onClick={()=>onEdit(p)}><Pencil size={15}/>Edit profile</button>}{onTasks&&<button type="button" className="btn secondary small" onClick={()=>onTasks(p)}><ClipboardCheck size={15}/>Joiner &amp; Exit Checklists</button>}{onAccess&&<button type="button" className="btn secondary small" onClick={()=>onAccess(p)}><Smartphone size={15}/>Employee App Access</button>}</div>
   <nav className="pd-profile-tabs" aria-label="Employee profile sections">{tabs.map(([key,label])=><button type="button" key={key} aria-pressed={tab===key} onClick={()=>setTab(key)}>{label}</button>)}</nav>
   <section key={tab} className="pd-profile-section" tabIndex={0} aria-label={tab==='overview'?'Employment details':tabs.find(t=>t[0]===tab)?.[1]}>
    {tab==='overview'&&<><h3>Employment details</h3>{facts([['Employee ID',p.employeeCode],['Email',p.email],['Mobile number',p.phone],['Team',p.teamName],['Department',p.departmentName],['Branch / location',p.branchName],['Assigned shift',p.shiftName],['Reports to',p.managerName||(p.managerId?'Not available':'HR (Company HR)')],['Employment type',human(p.employmentType)],['Joining date',displayDate(p.joiningDate)],['Work location',personal.workLocation],['Shift / roster note',personal.shiftName],['Probation end',personal.probationEnd?displayDate(personal.probationEnd):null],['Confirmation date',personal.confirmationDate?displayDate(personal.confirmationDate):null]])}</>}
    {tab==='personal'&&<><h3>Personal & emergency details</h3>{facts([['Gender',personal.gender?human(personal.gender):null],['Date of birth',personal.dob?displayDate(personal.dob):null],['Blood group',personal.bloodGroup],['Marital status',personal.maritalStatus],['Nationality',personal.nationality],['Residential address',personal.address],['City',personal.city],['State',personal.state],['PIN code',personal.pincode],['Emergency contact name',personal.emergencyContact],['Emergency contact phone',personal.emergencyPhone]])}</>}
    {tab==='salary'&&can('payroll')&&<><div className="pd-salary-banner"><Wallet size={22}/><div><span>MONTHLY PROFILE SALARY</span><strong>{p.monthlySalary==null?'Not added':currencyValue(p.monthlySalary,currency)}</strong></div></div><h3>Bank details</h3>{facts([['Bank name',personal.bankName],['Account holder name',personal.accountHolder],['Bank account number',personal.accountNumber],['IFSC',personal.ifsc],['Bank branch',personal.bankBranch]])}<p className="pd-profile-note">Effective salary revisions and manual monthly payroll amounts are managed in Payroll.</p></>}
    {tab==='compliance'&&<><h3>Compliance identifiers</h3>{facts([['Aadhaar number',personal.aadhaar],['PAN',personal.pan],['UAN',personal.uan],['PF number',personal.pfNumber],['ESIC number',personal.esicNumber]])}</>}
    {tab==='notes'&&<><h3>Qualifications & HR notes</h3>{facts([['Qualification',personal.qualification],['Previous experience',personal.experience],['Skills',personal.skills],['HR notes',personal.notes]])}</>}
   </section><footer className="pd-profile-footer"><ShieldCheck size={14}/><span>{p.updatedAt?'Updated '+displayDate(p.updatedAt):'Employee master record'}</span></footer>
  </>}
 </div></Modal>;
}
