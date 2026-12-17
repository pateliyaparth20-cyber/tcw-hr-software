'use client';
import {CompactActionIcon} from './compact-action-icon';
import React,{useEffect,useMemo,useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {Activity,ChevronRight,Cloud,Filter,KeyRound,MapPin,Monitor,MoreVertical,Plus,RefreshCw,Search,Server,Settings2,Signal,Smartphone,Trash2,Users,Wifi,WifiOff} from 'lucide-react';
import {Confirm,Empty,Failure,Loading,Modal,api,displayDate,useApp,useData} from './core';
import {Row,readable} from './config';
import {AttendanceMachineCatalogModal,DeviceLogModal,DeviceMappingModal,DeviceNativeSetupModal,DevicePager,DevicePunchModal,devicePageRows} from './device-tools';
import './device-design.css';

type PhoneLogin=Row&{employeeName:string;employeeCode:string;phone:string;email:string;userAgent:string;ip:string;createdAt:string;expiresAt:string};
function phoneDetails(agent:string){const ua=agent||'';const android=ua.match(/Android\s[\d.]+;\s*([^;)]+)/i);const version=/Android\s([\d.]+)/i.exec(ua)?.[1];const device=/iPhone/i.test(ua)?'iPhone':/iPad/i.test(ua)?'iPad':android?.[1]?.replace(/\s+Build\/.*$/i,'').trim()||(/Mobile/i.test(ua)?'Android phone':'Phone / tablet');const os=version?'Android '+version:/iPhone|iPad|iPod/i.test(ua)?'iOS / iPadOS':/Windows NT/i.test(ua)?'Windows':/Mac OS X/i.test(ua)?'macOS':/Linux/i.test(ua)?'Linux':'Unknown OS';const browser=/Edg\//i.test(ua)?'Microsoft Edge':/Firefox\//i.test(ua)?'Firefox':/Chrome\//i.test(ua)?'Chrome':/Safari\//i.test(ua)?'Safari':'Unknown browser';return {device,os,browser,mobile:/Android|iPhone|iPad|iPod|Mobile/i.test(ua)}}
type DeviceDraft={name:string;vendor:string;model:string;serialNumber:string;connectionMode:string;host:string;port:number;branchId:string;timezone:string};
const vendors=['TCW_MOBILE','BIOMAX','ZKTECO','ESSL','MATRIX','REALTIME','MANTRA','HIKVISION','CPPLUS','DAHUA','SUPREMA','ANVIZ','SPECTRA','VIRDI','GENERIC'];
const modes=['EMPLOYEE_APP','NATIVE_PUSH','CLOUD_PUSH','LAN_PULL','WIFI_LAN','MIDDLEWARE'];
const timezones=['Asia/Kolkata','UTC','Asia/Dubai','Asia/Singapore','Europe/London','America/New_York'];
const emptyDraft=():DeviceDraft=>({name:'',vendor:'BIOMAX',model:'SpeedFace 5SE Lite',serialNumber:'',connectionMode:'NATIVE_PUSH',host:'',port:4370,branchId:'',timezone:'Asia/Kolkata'});
const toDraft=(row:Row):DeviceDraft=>({name:String(row.name??''),vendor:String(row.vendor??'GENERIC'),model:String(row.model??''),serialNumber:String(row.serialNumber??''),connectionMode:String(row.connectionMode??'NATIVE_PUSH'),host:String(row.host??''),port:Number(row.port??5005),branchId:String(row.branchId??''),timezone:String(row.timezone??'Asia/Kolkata')});
const payload=(draft:DeviceDraft)=>{const mobile=draft.vendor==='TCW_MOBILE'||draft.connectionMode==='EMPLOYEE_APP';return {name:draft.name.trim(),vendor:mobile?'TCW_MOBILE':draft.vendor,model:mobile?'TCW Employee Face Scan':draft.model.trim(),serialNumber:mobile?'TCW-EMPLOYEE-APP':draft.serialNumber.trim(),connectionMode:mobile?'EMPLOYEE_APP':draft.connectionMode,host:mobile?'':draft.host.trim(),port:mobile?443:Number(draft.port||5005),branchId:draft.branchId||null,timezone:draft.timezone}};
const isOnline=(row:Row)=>['ONLINE','ACTIVE','READY'].includes(String(row.status??'').toUpperCase());
const isInactive=(row:Row)=>['INACTIVE','DISABLED'].includes(String(row.status??'').toUpperCase());
const deviceKind=(row:Row|DeviceDraft)=>String(row.connectionMode)==='EMPLOYEE_APP'||String(row.vendor)==='TCW_MOBILE'?'Mobile App':'Biometric Device';
const modeLabel=(value:any)=>readable(String(value??'').toLowerCase());
const vendorLabel=(value:any)=>String(value)==='TCW_MOBILE'?'TCW Mobile':readable(String(value??'').toLowerCase());

function DeviceIcon({row,large=false}:{row:Row|DeviceDraft;large?:boolean}){const mobile=String(row.connectionMode)==='EMPLOYEE_APP'||String(row.vendor)==='TCW_MOBILE';return <span className={'device-v3-icon '+(large?'large ':'')+(mobile?'mobile':'')}>{mobile?<Smartphone/>:<Monitor/>}</span>}
function StatusChip({row}:{row:Row}){if(isOnline(row))return <span className="device-v3-status online"><i/>Online</span>;if(isInactive(row))return <span className="device-v3-status inactive"><i/>Inactive</span>;return <span className="device-v3-status offline"><i/>{String(row.status??'OFFLINE')==='AWAITING_CONNECTION'?'Awaiting':'Offline'}</span>}
function DeviceField({label,children,required=false,className=''}:{label:string;children:React.ReactNode;required?:boolean;className?:string}){return <label className={'device-v3-field '+className}><span>{label}{required&&<b aria-hidden="true">*</b>}</span>{React.isValidElement(children)?React.cloneElement(children as React.ReactElement<any>,{'aria-label':label,'aria-required':required||undefined}):children}</label>}

const DEVICE_BATCH_SIZE=500;
const DEVICE_BATCH_LIMIT=5;
export async function loadDeviceInventory(signal?:AbortSignal){
 const read=(page:number)=>api(`devices?page=${page}&pageSize=${DEVICE_BATCH_SIZE}`,'GET',undefined,undefined,{signal});
 const first=await read(1);
 if(!Array.isArray(first?.items))throw new Error('Device inventory is unavailable.');
 const items=new Map<string,Row>(first.items.map((row:Row)=>[String(row.id),row]));
 const total=Number.isSafeInteger(first.total)&&first.total>=items.size?Number(first.total):null;
 let incomplete=false;
 const batches=total===null?1:Math.min(DEVICE_BATCH_LIMIT,Math.ceil(total/DEVICE_BATCH_SIZE));
 for(let page=2;page<=batches;page++){
  try{
   const batch=await read(page);
   if(batch?.page!==page||batch.total!==total||!Array.isArray(batch.items)||batch.items.length!==Math.min(DEVICE_BATCH_SIZE,(total??0)-(page-1)*DEVICE_BATCH_SIZE)){
    incomplete=true;break;
   }
   const size=items.size;
   for(const row of batch.items as Row[])if(!items.has(String(row.id)))items.set(String(row.id),row);
   if(items.size-size!==batch.items.length){incomplete=true;break;}
  }catch(error){if(signal?.aborted)throw error;incomplete=true;break;}
 }
 return {items:[...items.values()],total,incomplete,limited:total===null||items.size<total};
}

export function DeviceManagement(){
 const {can,mutate,notify}=useApp();
 const query=useQuery({queryKey:['devices?pageSize=500','inventory'],queryFn:({signal})=>loadDeviceInventory(signal),refetchInterval:query=>query.state.data?.total!=null&&query.state.data.total>DEVICE_BATCH_SIZE?30000:10000,refetchIntervalInBackground:false});
 const phoneLoginsQuery=useData('devices/employee-logins');
 const branches=useData('branches?pageSize=500',can('organization'));
 const rows:Row[]=query.data?.items??[],branchRows:Row[]=branches.data?.items??[];  const phoneLogins:PhoneLogin[]=(phoneLoginsQuery.data?.items??[]).filter((s:PhoneLogin)=>phoneDetails(s.userAgent).mobile);
 const canCreate=can('devices','CREATE'),canEdit=can('devices','EDIT'),canDelete=can('devices','DELETE'),canManage=can('devices','MANAGE');
 const [selectedId,setSelectedId]=useState(''),[creating,setCreating]=useState(false),[draft,setDraft]=useState<DeviceDraft>(emptyDraft()),[search,setSearch]=useState(''),[filter,setFilter]=useState<'ALL'|'ONLINE'|'OFFLINE'|'INACTIVE'>('ALL'),[saving,setSaving]=useState(false);
 const [baseDraft,setBaseDraft]=useState<DeviceDraft>(emptyDraft()),[actionBusy,setActionBusy]=useState(''),[typeFilter,setTypeFilter]=useState(''),[branchFilter,setBranchFilter]=useState(''),[page,setPage]=useState(1),[phonePage,setPhonePage]=useState(1),[switchTo,setSwitchTo]=useState<Row|'ADD'|null>(null),[rotateTarget,setRotateTarget]=useState<Row|null>(null);
 const dirty=JSON.stringify(draft)!==JSON.stringify(baseDraft);
 const [remove,setRemove]=useState<Row|null>(null),[catalog,setCatalog]=useState(false),[catalogSearch,setCatalogSearch]=useState('');
 const [nativeSetup,setNativeSetup]=useState<Row|null>(null),[punches,setPunches]=useState<Row|null>(null),[mapping,setMapping]=useState<Row|null>(null),[logs,setLogs]=useState<Row|null>(null),[gateway,setGateway]=useState<Row|null>(null);
 useEffect(()=>{if(creating)return;if(selectedId&&rows.some(row=>String(row.id)===selectedId))return;if(rows.length){setSelectedId(String(rows[0].id));setDraft(toDraft(rows[0]));setBaseDraft(toDraft(rows[0]))}},[rows,selectedId,creating]);
 const selected=creating?null:rows.find(row=>String(row.id)===selectedId)??null;
 useEffect(()=>{if(selected&&!creating&&!dirty){setDraft(toDraft(selected));setBaseDraft(toDraft(selected))}},[selectedId,selected?.updatedAt,creating]);
 const branchName=(id:any)=>branchRows.find(row=>String(row.id)===String(id))?.name??'Unassigned';
 const online=rows.filter(isOnline).length,inactive=rows.filter(isInactive).length,offline=rows.length-online-inactive;
 const filtered=useMemo(()=>rows.filter(row=>{const needle=search.trim().toLowerCase();if(needle&&!String([row.name,row.vendor,row.model,row.serialNumber,row.host,branchName(row.branchId)].join(' ')).toLowerCase().includes(needle))return false;if(typeFilter&&deviceKind(row)!==typeFilter)return false;if(branchFilter&&String(row.branchId??'')!==branchFilter)return false;if(filter==='ONLINE')return isOnline(row);if(filter==='INACTIVE')return isInactive(row);if(filter==='OFFLINE')return !isOnline(row)&&!isInactive(row);return true}),[rows,search,filter,branchRows,typeFilter,branchFilter]);
 const update=(patch:Partial<DeviceDraft>)=>setDraft(current=>({...current,...patch}));
 const mobile=draft.vendor==='TCW_MOBILE'||draft.connectionMode==='EMPLOYEE_APP';
 function applyOpen(row:Row){setCreating(false);setSelectedId(String(row.id));setDraft(toDraft(row));setBaseDraft(toDraft(row))}
 function open(row:Row){if(dirty)setSwitchTo(row);else applyOpen(row)}
 function applyAdd(){setCreating(true);setSelectedId('');setDraft(emptyDraft());setBaseDraft(emptyDraft())}
 function add(){if(dirty)setSwitchTo('ADD');else applyAdd()}
 async function save(){if(!draft.name.trim()||(!draft.serialNumber.trim()&&!mobile)||!(selected?canEdit:canCreate))return;if(!mobile&&['LAN_PULL','WIFI_LAN'].includes(draft.connectionMode)&&!draft.host.trim()){notify('Enter a device host for LAN / Wi-Fi mode.',true);return;}setSaving(true);try{const result=await mutate('devices'+(selected?'/'+selected.id:''),selected?'PATCH':'POST',{...payload(draft),...(selected?{expectedSettings:payload(baseDraft)}:{})});setBaseDraft(toDraft(result));setDraft(toDraft(result));if(!selected&&result?.id){setCreating(false);setSelectedId(String(result.id));setDraft(toDraft(result));if(result.connectionMode==='NATIVE_PUSH')setNativeSetup({...result,fallbackKey:result.pushSecret});else if(result?.pushSecret)setGateway(result)}}catch{}finally{setSaving(false)}}
 async function test(row:Row){setActionBusy('test');try{const result=await mutate('devices/'+row.id+'/test','POST',{});notify(result?.message??'Connection test completed.')}catch(e:any){notify(e?.message??'Connection test failed.',true)}finally{setActionBusy('')}}
 async function rotate(row:Row){setActionBusy('rotate');try{const result=await mutate('devices/'+row.id+'/rotate-secret','POST',{});setGateway({...result.device,...result});setRotateTarget(null)}catch{}finally{setActionBusy('')}}
 const choosePreset=(preset:Row)=>{setCatalog(false);setCreating(true);setSelectedId('');const next={...emptyDraft(),name:String(preset.name??''),vendor:String(preset.vendor??'GENERIC'),model:String(preset.model??''),serialNumber:String(preset.serialNumber??''),connectionMode:String(preset.connectionMode??'NATIVE_PUSH'),host:String(preset.host??''),port:Number(preset.port??5005),timezone:String(preset.timezone??'Asia/Kolkata'),branchId:''};setDraft(next);setBaseDraft(next)};

 if(query.isLoading)return <Loading/>;
 if(query.error&&!query.data)return <Failure error={query.error} retry={()=>query.refetch()}/>;

 return <div className="device-v3 device-workspace">
  <header className="device-v3-head"><div><h1>Devices</h1></div><div className="device-v3-head-actions">{canCreate&&<button className="btn secondary" onClick={()=>setCatalog(true)}><Monitor size={17}/>Attendance Sources</button>}{canCreate&&<button className="btn primary" onClick={add} aria-label="Add Device" title="Add Device"><CompactActionIcon kind="add"/>Add</button>}</div></header>
  <div className="dashboard-metrics">
   {[
    {icon:Monitor,label:'Attendance sources',value:query.data?.total??rows.length},
    {icon:Wifi,label:'Online / ready',value:online},
    {icon:WifiOff,label:'Needs attention',value:offline},
    {icon:Smartphone,label:'Recent employee phone logins',value:phoneLogins.length},
   ].map(card=><article className="dashboard-metric" key={card.label}><div><span>{card.label}</span><card.icon size={20}/></div><strong>{card.value}</strong></article>)}
  </div>
  <div className="device-v3-layout">
   <aside className="device-v3-list-panel">
    <div className="device-v3-list-head"><div><h2>All Devices</h2><span>{query.data?.total??rows.length}</span></div></div>
    {query.error&&query.data&&<div className="dt-note warning" role="status">Device refresh failed. Showing the last loaded inventory. <button type="button" className="btn secondary small" onClick={()=>query.refetch()}>Retry</button></div>}
    {query.data?.limited&&<div className="dt-note warning" role="status">{rows.length} {query.data.total!==null?`of ${query.data.total} `:'loaded '}devices available. Search, filters and status counts use loaded devices only. {query.data.incomplete?<button type="button" className="btn secondary small" onClick={()=>query.refetch()}>Retry</button>:query.data.total!==null?`Inventory loading is limited to ${DEVICE_BATCH_SIZE*DEVICE_BATCH_LIMIT} devices in this view.`:'The complete inventory size is unavailable.'}</div>}
    <div className="device-v3-tabs"><button className={filter==='ALL'?'active':''} type="button" aria-pressed={filter==='ALL'} onClick={()=>{setFilter('ALL');setPage(1)}}>All <span>{rows.length}</span></button><button className={filter==='ONLINE'?'active':''} type="button" aria-pressed={filter==='ONLINE'} onClick={()=>{setFilter('ONLINE');setPage(1)}}><i className="online"/>Online <span>{online}</span></button><button className={filter==='OFFLINE'?'active':''} type="button" aria-pressed={filter==='OFFLINE'} onClick={()=>{setFilter('OFFLINE');setPage(1)}}><i className="offline"/>Offline <span>{offline}</span></button><button className={filter==='INACTIVE'?'active':''} type="button" aria-pressed={filter==='INACTIVE'} onClick={()=>{setFilter('INACTIVE');setPage(1)}}><i className="inactive"/>Inactive <span>{inactive}</span></button></div>
    <label className="device-v3-search"><Search size={17}/><input value={search} onChange={e=>{setSearch(e.target.value);setPage(1)}} aria-label="Search devices" placeholder="Search name, serial or host"/><Filter size={16}/></label>
    <div className="dw-filters"><select aria-label="Device source type" value={typeFilter} onChange={e=>{setTypeFilter(e.target.value);setPage(1)}}><option value="">All source types</option><option>Biometric Device</option><option>Mobile App</option></select><select aria-label="Device branch" value={branchFilter} onChange={e=>{setBranchFilter(e.target.value);setPage(1)}}><option value="">All branches</option>{branchRows.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
    {Number(branches.data?.total)>branchRows.length&&<p className="dt-note">Branch options are limited to the first {branchRows.length} branches.</p>}
    <div className="device-v3-list">{!filtered.length?<Empty title="No matching devices" description={query.data?.limited?'No matches in the loaded inventory.':undefined}/>:devicePageRows(filtered,page).map(row=><button key={row.id} type="button" className={'device-v3-list-item '+(selected?.id===row.id?'active':'')} onClick={()=>open(row)}><DeviceIcon row={row}/><span className="device-v3-list-copy"><span><strong>{row.name}</strong><StatusChip row={row}/></span><small>{vendorLabel(row.vendor)} {row.model?'· '+row.model:''}</small><em><MapPin size={13}/>{branchName(row.branchId)}{row.host?' · '+row.host:''}</em></span><ChevronRight size={18}/></button>)}</div>
    <DevicePager count={filtered.length} page={page} setPage={setPage} label="devices"/>
   </aside>
   <main className="device-v3-editor">
    <div className="device-v3-editor-head"><div><h2>{creating?'Add Device':selected?'Device details':'Register your first source'}</h2></div>{selected?<StatusChip row={selected}/>:<span className="device-v3-status inactive"><i/>New</span>}</div>
    <div className="device-v3-editor-body">{dirty&&<div className="dt-note">Unsaved changes · live status refresh keeps your edits.</div>}{selected?.lastError&&<div className="dt-note warning"><strong>Connection needs attention</strong><p>{selected.lastError}</p></div>}
     <section className="device-v3-identity"><DeviceIcon row={draft} large/><div><strong>{draft.name||'New Attendance Device'}</strong><span>{deviceKind(draft)}</span><small>{vendorLabel(draft.vendor)} {draft.model?'· '+draft.model:''}</small></div>{selected&&<div className="device-v3-live-meta"><span><Signal size={15}/>Last seen <strong>{selected.lastSeenAt?displayDate(selected.lastSeenAt):'Never'}</strong></span><span><RefreshCw size={15}/>Last sync <strong>{selected.lastSync?displayDate(selected.lastSync):'Never'}</strong></span></div>}</section>
     <section className="device-v3-section">
      <div className="device-v3-section-title"><div><h3>Device Information</h3></div><Monitor size={19}/></div>
      <div className="device-v3-grid two">
       <DeviceField label="Device Name" required><input disabled={!creating&&!canEdit} value={draft.name} onChange={e=>update({name:e.target.value})} placeholder="Main Office Device"/></DeviceField>
       <DeviceField label="Source / Brand" required><select disabled={!creating&&!canEdit} value={draft.vendor} onChange={e=>{const vendor=e.target.value;update({vendor,connectionMode:vendor==='TCW_MOBILE'?'EMPLOYEE_APP':draft.connectionMode==='EMPLOYEE_APP'?'NATIVE_PUSH':draft.connectionMode,port:vendor==='TCW_MOBILE'?443:draft.port===443?4370:draft.port})}}>{vendors.map(v=><option key={v} value={v}>{vendorLabel(v)}</option>)}</select></DeviceField>
       <DeviceField label="Model / App"><input value={mobile?'TCW Employee Face Scan':draft.model} disabled={mobile||(!creating&&!canEdit)} onChange={e=>update({model:e.target.value})} placeholder="SpeedFace 5SE Lite"/></DeviceField>
       <DeviceField label="Serial / Source ID" required><input value={mobile?'TCW-EMPLOYEE-APP':draft.serialNumber} disabled={mobile||(!creating&&!canEdit)} onChange={e=>update({serialNumber:e.target.value})} placeholder="Device serial number"/></DeviceField>
       <DeviceField label="Branch / Location"><select disabled={!creating&&!canEdit} value={draft.branchId} onChange={e=>update({branchId:e.target.value})}><option value="">Unassigned</option>{branchRows.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></DeviceField>
       <DeviceField label="Timezone" required><select disabled={!creating&&!canEdit} value={draft.timezone} onChange={e=>update({timezone:e.target.value})}>{!timezones.includes(draft.timezone)&&<option value={draft.timezone}>{draft.timezone}</option>}{timezones.map(v=><option key={v} value={v}>{v}</option>)}</select></DeviceField>
      </div>
     </section>
     <section className="device-v3-section">
      <div className="device-v3-section-title"><div><h3>Connection Settings</h3></div><Server size={19}/></div>
      <div className="device-v3-grid three"><DeviceField label="Communication Mode" required className="span-3"><select value={mobile?'EMPLOYEE_APP':draft.connectionMode} disabled={mobile||(!creating&&!canEdit)} onChange={e=>update({connectionMode:e.target.value,...(e.target.value==='EMPLOYEE_APP'?{vendor:'TCW_MOBILE',port:443}:{})})}>{modes.map(v=><option key={v} value={v}>{modeLabel(v)}</option>)}</select></DeviceField>{!mobile&&<><DeviceField label="LAN IP / Host" className="span-2"><input disabled={!creating&&!canEdit} value={draft.host} onChange={e=>update({host:e.target.value})} placeholder="192.168.1.201"/></DeviceField><DeviceField label="Port" required><input disabled={!creating&&!canEdit} type="number" min={1} max={65535} value={draft.port} onChange={e=>update({port:Number(e.target.value)})}/></DeviceField></>}</div>
      {selected&&canManage&&<div className="device-v3-connection-actions"><button className="btn secondary" disabled={!!actionBusy} onClick={()=>test(selected)}>{mobile?<Smartphone size={17}/>:<Wifi size={17}/>} {mobile?'Check App Status':'Test Connection'}</button>{!mobile&&<button className="btn secondary" onClick={()=>setNativeSetup(selected)}><Settings2 size={17}/>Device Setup</button>}</div>}
     </section>
     <section className="device-v3-section">
      <div className="device-v3-section-title"><div><h3>Attendance & Sync</h3></div><Activity size={19}/></div>
      <div className="device-v3-info-grid"><article><span className="blue"><Activity/></span><div><small>Punch Capture</small><strong>IN & OUT attendance</strong><em>Processed by TCW attendance engine</em></div></article><article><span className={selected&&isOnline(selected)?'green':'slate'}>{selected&&isOnline(selected)?<Wifi/>:<WifiOff/>}</span><div><small>Connection State</small><strong>{selected?readable(String(selected.status??'unknown').toLowerCase()):'Not connected yet'}</strong><em>{selected?.lastSeenAt?'Last seen '+displayDate(selected.lastSeenAt):'No live heartbeat yet'}</em></div></article><article><span className="violet"><Cloud/></span><div><small>Integration</small><strong>{modeLabel(draft.connectionMode)}</strong><em>{mobile?'Signed-in Employee Face Scan':'Device to server attendance sync'}</em></div></article></div>
      {selected&&<div className="device-v3-tools"><button onClick={()=>setPunches(selected)}><Activity size={17}/><span><strong>{mobile?'Face Scan Punches':'Live Punches'}</strong><small>View recent attendance events</small></span><ChevronRight size={17}/></button>{!mobile&&<button onClick={()=>setMapping(selected)}><Users size={17}/><span><strong>Map Employees</strong><small>Link device users to employees</small></span><ChevronRight size={17}/></button>}<button onClick={()=>setLogs(selected)}><Server size={17}/><span><strong>{mobile?'Activity Log':'Sync Log'}</strong><small>Review device integration events</small></span><ChevronRight size={17}/></button>{!mobile&&canManage&&<button disabled={!!actionBusy} onClick={()=>setRotateTarget(selected)}><KeyRound size={17}/><span><strong>Gateway Key</strong><small>Rotate middleware secret safely</small></span><ChevronRight size={17}/></button>}</div>}
     </section>
    </div>
    <footer className="device-v3-footer"><div>{selected&&canDelete&&<button className="btn danger" onClick={()=>setRemove(selected)}><Trash2 size={17}/>Delete Device</button>}</div><div>{(creating||dirty)&&<button className="btn secondary" onClick={()=>{if(selected){setDraft(baseDraft)}else{setCreating(false);if(rows[0])applyOpen(rows[0])}}}>Cancel</button>}{(selected?canEdit:canCreate)&&<button className="btn primary" disabled={saving||(!mobile&&(!Number.isInteger(draft.port)||draft.port<1||draft.port>65535))||!draft.name.trim()||(!mobile&&!draft.serialNumber.trim())} onClick={save}>{saving?'Saving…':!selected?'Create Device':'Update Device'}</button>}</div></footer>
   </main>
  </div>
  <section className="dw-phone-logins" aria-label="Signed-in employee phones">
   <header>
    <div className="dw-phone-heading"><span><Smartphone size={19} aria-hidden="true"/></span><h2>Signed-in employee phones</h2></div>
    {phoneLoginsQuery.data&&<span className="dw-phone-count">{phoneLogins.length} shown</span>}
   </header>
   {phoneLoginsQuery.data&&<p className="dw-phone-state">Phones from the latest 500 active employee sessions only. Older sessions are not shown.</p>}
   {phoneLoginsQuery.error&&<div className="dw-phone-state" role="status">{phoneLoginsQuery.data?'Showing the last known sessions. Reconnecting…':phoneLoginsQuery.error.message}</div>}
   {phoneLoginsQuery.isLoading?<div className="dw-phone-state" role="status">Loading phone sign-ins…</div>:phoneLoginsQuery.data&&(phoneLogins.length===0?<div className="dw-phone-state">No mobile sign-ins in the returned sessions.</div>:<><div className="dw-phone-grid">
    {devicePageRows(phoneLogins,phonePage).map(login=>{
     const info=phoneDetails(login.userAgent);
     return <article key={login.id}>
      <div className="dw-phone-title"><span><Smartphone size={17} aria-hidden="true"/></span><div><strong>{login.employeeName}</strong><small>{login.employeeCode} · {info.device}</small></div></div>
      <dl>
       <div><dt>Device software</dt><dd>{info.os} · {info.browser}</dd></div>
       <div><dt>Employee phone</dt><dd>{login.phone||'Not added'}</dd></div>
       <div><dt>Signed in</dt><dd>{displayDate(login.createdAt)}</dd></div>
       <div><dt>Session expires</dt><dd>{displayDate(login.expiresAt)}</dd></div>
      </dl>
      <details><summary>Device details</summary><dl><div><dt>IP address</dt><dd>{login.ip||'Unavailable'}</dd></div></dl><code>{login.userAgent||'Device details unavailable'}</code></details>
     </article>;
    })}
   </div><DevicePager count={phoneLogins.length} page={phonePage} setPage={setPhonePage} label="phone sign-ins"/></>)}
  </section>
  {catalog&&<AttendanceMachineCatalogModal search={catalogSearch} setSearch={setCatalogSearch} onClose={()=>setCatalog(false)} onSelect={choosePreset}/>}
  {nativeSetup&&<DeviceNativeSetupModal device={nativeSetup} onClose={()=>setNativeSetup(null)}/>}
  {punches&&<DevicePunchModal device={punches} onClose={()=>setPunches(null)}/>}
  {mapping&&<DeviceMappingModal device={mapping} onClose={()=>setMapping(null)}/>}
  {logs&&<DeviceLogModal device={logs} onClose={()=>setLogs(null)}/>}
  {gateway&&<Modal title="Gateway key" onClose={()=>setGateway(null)} wide><div className="modal-body credential-sheet"><p>This secret is used only for middleware / REST gateway integrations. Save it securely when it is shown.</p><div className="profile-grid"><div><span>Device</span><strong>{gateway.name??gateway.device?.name??selected?.name}</strong></div><div><span>Serial</span><strong>{gateway.serialNumber??gateway.device?.serialNumber??selected?.serialNumber}</strong></div><div className="span-two"><span>Gateway key</span><strong className="mono-secret">{gateway.pushSecret??'Generated key is not available in this response.'}</strong></div></div>{gateway.pushSecret&&<button className="btn primary" onClick={()=>navigator.clipboard.writeText(String(gateway.pushSecret)).then(()=>notify('Gateway key copied.')).catch(()=>notify('Clipboard is unavailable. Select and copy the key.',true))}>Copy gateway key</button>}</div></Modal>}
  {switchTo&&<Confirm title="Discard unsaved changes?" description="Your device edits have not been saved." onClose={()=>setSwitchTo(null)} onConfirm={async()=>{if(switchTo==='ADD')applyAdd();else applyOpen(switchTo);setSwitchTo(null)}}/>}
  {rotateTarget&&<Confirm title="Rotate gateway key?" description="The old key will stop working. Update your middleware integration with the new key after rotation." onClose={()=>setRotateTarget(null)} onConfirm={async()=>rotate(rotateTarget)}/>}
  {remove&&<Confirm title="Delete device?" description="This removes an unused attendance source and its configuration. Devices with recorded punches cannot be deleted because attendance history must be retained." onClose={()=>setRemove(null)} onConfirm={async()=>{await mutate('devices/'+remove.id,'DELETE');setRemove(null);setCreating(false);setSelectedId('')}}/>}
 </div>
}
