'use client';
import {hrFormatLocale} from './hr-login-locale';
import {PasswordField} from './password-field';
import {DEFAULT_PRODUCT_LOGO} from '../branding';
import {LogoImage} from './image-brand';
export {LogoImage} from './image-brand';
import {fetchCompleteResponse} from './api-request';
import {useProductLogo} from './product-logo';
import './controls.css';
import './modal-scroll.css';
import {lockBackgroundScroll} from './overlay-scroll';
import {billingLimited,billingPermissionBlocked} from '../billing-access';
import {planAllowsResource} from '../plan-access';
import {BrandedLoading} from './loading-branding';
import {LocalLoadingScope,ScopedLoading} from './loading-boundary';
import React,{createContext,useContext,useEffect,useRef,useState,useId,useMemo} from 'react';
import {useQuery,QueryClient,QueryClientProvider,useQueryClient} from '@tanstack/react-query';
import {io} from 'socket.io-client';
import {X,LoaderCircle,AlertCircle,Check,Inbox,ChevronRight,Clock3} from 'lucide-react';
import {Field,Row,readable} from './config';
import {avatarInitials,avatarPhotoSrc} from './avatar';
import {liveRefreshInterval,shouldRefreshForServerChange} from './live-refresh';
import {employeePlanExpiredCode} from '../billing-access';
import {apiResponseError} from './api-error';
import {FieldValidationError,type FieldErrors} from '../validation/field-errors';
import {focusFormError,nativeFieldErrors,visibleFieldErrors,trackNativeValidation,showInlineFormErrors} from './form-validation';
import './field-validation.css';
export type Session={user:Row;csrf:string;company?:Row;proxy?:Row;sessionExpiresAt?:string};
let recentLogin:{session:Session;time:number}|null=null;
let workspaceQueries:{key:string;client:QueryClient}|null=null;

function workspaceCacheKey(session:Session){
  const {user,company,proxy,csrf}=session;
  return JSON.stringify([csrf,user.id,user.scope,user.role,user.roleOnboarding,user.mustChangePassword,user.permissions,company?.id,company?.plan,company?.status,!!proxy]);
}
function workspaceQueryClient(key:string){
  if(typeof window!=='undefined'&&workspaceQueries?.key===key)return workspaceQueries.client;
  const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:5000,refetchOnWindowFocus:true,refetchOnReconnect:true}}});
  if(typeof window!=='undefined'){workspaceQueries?.client.clear();workspaceQueries={key,client};}
  return client;
}
// Accept only a freshly verified server response. Never promote a storage snapshot.
export function stageFreshSession(session:Session){
  if(!session?.user?.scope||!session.csrf||!session.sessionExpiresAt||Date.parse(session.sessionExpiresAt)<=Date.now()||!Number.isFinite(Date.parse(session.sessionExpiresAt))||(session.user.scope!=='PLATFORM'&&!session.company?.id))return;
  recentLogin={session,time:Date.now()};
}
export function takeFreshLoginSession(scope:'TENANT'|'PLATFORM'|'ANY'){
  const entry=recentLogin;
  recentLogin=null;
  if(!entry||Date.now()-entry.time>10000||Date.parse(entry.session.sessionExpiresAt??'')<=Date.now()||scope!=='ANY'&&entry.session.user.scope!==scope)return null;
  return entry.session;
}
export function prefetchDashboard(session:Session){
  if(!session.user.roleOnboarding&&!session.user.mustChangePassword&&session.user.permissions?.includes('dashboard:VIEW')){
    void workspaceQueryClient(workspaceCacheKey(session)).prefetchQuery({queryKey:['dashboard'],queryFn:()=>api('dashboard')});
  }
}
export function notificationTarget(row:Row){
  const explicit=String(row.target??row.url??'').trim();
  if(/^\/(?![\/\\])/.test(explicit)&&!/[\\\u0000-\u0020]/.test(explicit))return explicit;
  const text=(String(row.title??'')+' '+String(row.message??'')).toLowerCase();
  const routes:[RegExp,string][]=[
    [/scheduled report/,'/reports'],
    [/attendance|punch|clock.?in|clock.?out|late|absent/,'/attendance'],
    [/leave|time.?off|holiday/,'/leave'],
    [/payroll|salary|payslip|wage/,'/payroll'],
    [/employee|people|joining|onboard/,'/employees'],
    [/device|biometric|face|fingerprint/,'/devices'],
    [/support|ticket/,'/support'],
    [/invoice|payment|subscription|plan|trial|billing/,'/settings'],
    [/document|policy|letter/,'/documents'],
    [/recruit|candidate|interview|job/,'/recruitment'],
    [/expense|reimbursement/,'/expenses'],
    [/travel|trip/,'/travel'],
    [/asset|laptop|equipment/,'/assets'],
    [/performance|goal|review/,'/goals'],
    [/company profile|company setting|workspace/,'/settings'],
    [/profile|account|security|password/,'/profile'],
    [/report|analytics/,'/reports'],
    [/software update|new version|update available/,'/software-update']
  ];
  return routes.find(([rx])=>rx.test(text))?.[1]??'/notifications';
}

export const TCW_PRODUCT_LOGO=DEFAULT_PRODUCT_LOGO;
export function BrandLogo({alt='TCW HR Software',className}:{alt?:string;className?:string}){
 const src=useProductLogo();
 return <LogoImage src={src} alt={alt} className={className} decoding="async" draggable={false}/>;
}

const LOCAL_SESSION_KEY='tcw_local_session';
const LOCAL_SESSION_BACKUP_KEY='tcw_local_session_backup';
const LOCAL_SESSION_SNAPSHOT_KEY='tcw_local_session_snapshot';
const LEGACY_LOCAL_SESSION_KEYS=['tcw_local_session_v127','tcw_local_session_v126','tcw_local_session_v125'];
function readStorage(kind:'session'|'local',key:string){
  if(typeof window==='undefined')return null;
  try{return (kind==='session'?window.sessionStorage:window.localStorage).getItem(key)}catch{return null}
}
function writeStorage(kind:'session'|'local',key:string,value:string){
  if(typeof window==='undefined')return;
  try{(kind==='session'?window.sessionStorage:window.localStorage).setItem(key,value)}catch{}
}
function removeStorage(kind:'session'|'local',key:string){
  if(typeof window==='undefined')return;
  try{(kind==='session'?window.sessionStorage:window.localStorage).removeItem(key)}catch{}
}
export function getLocalSessionToken(){
  if(typeof window==='undefined')return null;
  const current=readStorage('session',LOCAL_SESSION_KEY);
  if(current)return current;
  // Mobile browsers/WebViews can discard sessionStorage during a navigation or tab
  // restoration. Keep a local-development backup of the exact server-issued token.
  const backup=readStorage('local',LOCAL_SESSION_BACKUP_KEY);
  if(backup){writeStorage('session',LOCAL_SESSION_KEY,backup);return backup;}
  for(const key of LEGACY_LOCAL_SESSION_KEYS){
    const legacy=readStorage('session',key);
    if(legacy){writeStorage('session',LOCAL_SESSION_KEY,legacy);removeStorage('session',key);return legacy;}
  }
  return null;
}
export function saveLocalSessionSnapshot(session:any){
  if(typeof window==='undefined'||!session?.user?.scope||!session?.csrf)return;
  const safe={user:session.user,csrf:session.csrf,...(session.company?{company:session.company}:{}),...(session.proxy?{proxy:session.proxy}:{})};
  const encoded=JSON.stringify(safe);
  writeStorage('session',LOCAL_SESSION_SNAPSHOT_KEY,encoded);
  // Keep the persistent snapshot only on local/LAN development. Production sessions
  // stay in sessionStorage and are still verified against the server on navigation.
  if(isLocalBrowser())writeStorage('local',LOCAL_SESSION_SNAPSHOT_KEY,encoded);
}
export function getLocalSessionSnapshot(scope?:'TENANT'|'PLATFORM'|'ANY'){
  if(typeof window==='undefined')return null;
  const raw=readStorage('session',LOCAL_SESSION_SNAPSHOT_KEY)??(isLocalBrowser()?readStorage('local',LOCAL_SESSION_SNAPSHOT_KEY):null);
  if(!raw)return null;
  try{
    const value=JSON.parse(raw) as Session;
    if(!value?.user?.scope||!value?.csrf)throw new Error('invalid');
    if(scope&&scope!=='ANY'&&value.user.scope!==scope)return null;
    writeStorage('session',LOCAL_SESSION_SNAPSHOT_KEY,raw);
    return value;
  }catch{removeStorage('session',LOCAL_SESSION_SNAPSHOT_KEY);removeStorage('local',LOCAL_SESSION_SNAPSHOT_KEY);return null;}
}
export function clearLocalSessionState(){
  if(typeof window==='undefined')return;
  recentLogin=null;workspaceQueries?.client.clear();workspaceQueries=null;
  removeStorage('session',LOCAL_SESSION_KEY);
  removeStorage('local',LOCAL_SESSION_BACKUP_KEY);
  removeStorage('session',LOCAL_SESSION_SNAPSHOT_KEY);
  removeStorage('local',LOCAL_SESSION_SNAPSHOT_KEY);
  for(const key of LEGACY_LOCAL_SESSION_KEYS)removeStorage('session',key);
}
export function isLocalBrowser(){
  if(typeof window==='undefined')return false;
  const host=window.location.hostname;
  const port=window.location.port;
  if(host==='localhost'||host==='127.0.0.1'||host==='::1')return true;
  if(/^10\./.test(host)||/^192\.168\./.test(host))return true;
  const match=host.match(/^172\.(\d+)\./);
  if(!!match&&Number(match[1])>=16&&Number(match[1])<=31)return true;
  // Windows host names and mDNS names are also common when opening the local QA
  // server from a phone. Restrict this convenience to plain HTTP on TCW ports so
  // a normal HTTPS production domain is never treated as local development.
  if(window.location.protocol==='http:'&&['3000','3001'].includes(port)&&(host.endsWith('.local')||!host.includes('.')))return true;
  return false;
}
function requestTimeout(path:string,method:string,data:any){
  const local=isLocalBrowser();
  if(!local&&path==='auth/signup-verification')return method==='GET'?110000:75000;
  if(!local&&(path==='auth/signup'||path==='auth/role-onboarding/request'))return 75000;
  if(path==='auth/me')return local?6000:15000;
  if(path==='auth/login'||path==='auth/signup'||path==='auth/forgot-password'||path==='auth/reset-password')return local?20000:30000;
  if(data instanceof FormData)return 65000;
  return method==='GET'?30000:45000;
}
function sleep(ms:number){return new Promise(resolve=>setTimeout(resolve,ms));}
async function requestOnce(path:string,method:string,data:any,csrf:string|undefined,localSession:string|null,signal?:AbortSignal){
  const form=data instanceof FormData;
  return fetchCompleteResponse('/api/'+path,{method,signal,credentials:'include',cache:'no-store',headers:{...(!form&&data!==undefined?{'Content-Type':'application/json'}:{}),...(csrf?{'X-CSRF-Token':csrf}:{}),...(localSession?{'X-TCW-Local-Session':localSession}:{})},...(data!==undefined?{body:form?data:JSON.stringify(data)}:{})},requestTimeout(path,method,data));
}
export async function api(path:string,method='GET',data?:any,csrf?:string,options:{signal?:AbortSignal;persistSession?:boolean}={}){
  const active=typeof document==='undefined'||method==='GET'?null:document.activeElement?.closest('form');
  const localSession=getLocalSessionToken();
  const authCritical=['auth/login','auth/signup','auth/me'].includes(path);
  const attempts=isLocalBrowser()&&authCritical?2:1;
  let response:Response|undefined;
  let lastError:any;
  for(let attempt=0;attempt<attempts;attempt++){
    try{
      options.signal?.throwIfAborted();
      response=await requestOnce(path,method,data,csrf,localSession,options.signal);
      if(response.ok||![502,503,504].includes(response.status)||attempt===attempts-1)break;
    }catch(e:any){
      lastError=e;
      options.signal?.throwIfAborted();
      if(attempt===attempts-1)break;
    }
    await sleep(350);
  }
  if(!response){
    const message=['AbortError','TimeoutError'].includes(lastError?.name)?(path.startsWith('auth/')?'The server is taking too long to respond. Please try again.':'The server did not respond in time. Please try again.'):'Unable to reach TCW HR Software. Please check your connection and try again.';
    if(typeof window!=='undefined'&&!path.startsWith('agent'))window.dispatchEvent(new CustomEvent('tcw-app-error',{detail:{path,status:0,message}}));
    throw new Error(message);
  }
  if(!response.ok){
    const error=await apiResponseError(response,path),message=error.message;
    if(path==='auth/logout')clearLocalSessionState();
    if(!path.startsWith('auth/')&&'code' in error&&error.code===employeePlanExpiredCode&&typeof window!=='undefined'){
      window.dispatchEvent(new Event('tcw-employee-plan-expired'));
    }
    if(response.status===401&&!path.startsWith('auth/')){
      clearLocalSessionState();
      if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('tcw-session-expired',{detail:{message}}));
    }
    if(typeof window!=='undefined'&&response.status>=500&&!path.startsWith('agent'))window.dispatchEvent(new CustomEvent('tcw-app-error',{detail:{path,status:response.status,message}}));
    if(error instanceof FieldValidationError&&active?.isConnected&&!active.matches('.entry-form,.record-form,.platform-company-form')){
      const fields=visibleFieldErrors(active,error);
      if(Object.keys(fields).length)showInlineFormErrors(active,fields);
    }
    throw error;
  }
  options.signal?.throwIfAborted();
  if(response.status===204)return {};
  const result=await response.json();
  options.signal?.throwIfAborted();
  if(typeof window!=='undefined'){
    if((path==='auth/login'||path==='auth/signup')&&result?.localSessionToken){writeStorage('session',LOCAL_SESSION_KEY,result.localSessionToken);writeStorage('local',LOCAL_SESSION_BACKUP_KEY,result.localSessionToken);}
    if(options.persistSession!==false){
      if(['auth/login','auth/signup','auth/me'].includes(path)&&result?.user?.scope&&result?.csrf)saveLocalSessionSnapshot(result);
      if(path==='auth/login')stageFreshSession(result);
    }
    if((path==='auth/login'||path==='auth/signup')&&result?.user?.scope)writeStorage('local','tcw_portal_scope',String(result.user.scope));
    if(path==='auth/logout')clearLocalSessionState();
  }
  return result;
}
function LiveDataStatus({client}:{client:QueryClient}){
  const [status,setStatus]=useState<{offline:boolean;updated:number}|null>(null);
  useEffect(()=>{
    const update=()=>{
      const offline=!navigator.onLine;
      const queries=client.getQueryCache().findAll({type:'active'}).filter(query=>query.state.dataUpdatedAt>0);
      const affected=offline?queries:queries.filter(query=>{
        const error=query.state.error as {status?:number}|null;
        return !!error&&(error.status==null||error.status>=500);
      });
      const updated=affected.length?Math.min(...affected.map(query=>query.state.dataUpdatedAt)):0;
      const next=offline||affected.length?{offline,updated}:null;
      setStatus(previous=>previous?.offline===next?.offline&&previous?.updated===next?.updated?previous:next);
    };
    const unsubscribe=client.getQueryCache().subscribe(update);
    window.addEventListener('online',update);
    window.addEventListener('offline',update);
    update();
    return ()=>{unsubscribe();window.removeEventListener('online',update);window.removeEventListener('offline',update);};
  },[client]);
  if(!status)return null;
  const time=status.updated?new Intl.DateTimeFormat('en-IN',{hour:'numeric',minute:'2-digit'}).format(status.updated):'';
  return <div className="workspace-live-status" role="status">
    {status.offline?'Offline. Data will update when you reconnect.':'Live updates delayed.'}{time&&<> Last updated {time}.</>}
  </div>;
}
const Context=createContext<any>(null);
export function useApp(){return useContext(Context) as {session:Session;can:(r:string,a?:string)=>boolean;notify:(v:string,error?:boolean)=>void;mutate:(path:string,method:string,data?:any)=>Promise<any>;currency:string};}
export function Providers({children,session}:{children:React.ReactNode;session:Session}){
  const cacheKey=workspaceCacheKey(session);
  const client=useMemo(()=>workspaceQueryClient(cacheKey),[cacheKey]);
  useEffect(trackNativeValidation,[]);
  const[toast,setToast]=useState<{text:string;error:boolean}|null>(null);
  const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const notify=(text:string,error=false)=>{setToast({text,error});if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(()=>setToast(null),6000);};
  useEffect(()=>()=>{if(timer.current)clearTimeout(timer.current)},[]);
  useEffect(()=>{
    if(typeof window==='undefined'||session.user.roleOnboarding||process.env.NEXT_PUBLIC_REALTIME_ENABLED==='false')return;
    let refreshTimer:ReturnType<typeof setTimeout>|null=null;
    const localSessionToken=getLocalSessionToken();
    const socket=io({path:'/socket.io',withCredentials:true,...(localSessionToken?{auth:{localSessionToken}}:{})});
    const changedResources=new Set<string|undefined>();
    const scheduleRefresh=(payload?:{resource?:string})=>{
      changedResources.add(payload?.resource);
      if(refreshTimer)return;
      refreshTimer=setTimeout(()=>{
        refreshTimer=null;
        const resources=[...changedResources];
        changedResources.clear();
        void client.invalidateQueries({
          predicate:query=>resources.some(resource=>shouldRefreshForServerChange(String(query.queryKey[0]??''),resource)),
          refetchType:'active',
        });
      },250);
    };
    socket.on('changed',scheduleRefresh);
    let connected=false;
    socket.on('connect',()=>{if(connected)void client.refetchQueries({type:'active'});connected=true;});
    return()=>{if(refreshTimer)clearTimeout(refreshTimer);socket.off('changed',scheduleRefresh);socket.disconnect()};
  },[client,session.user.roleOnboarding]);
  useEffect(()=>{const openPicker=(event:MouseEvent)=>{const target=event.target instanceof Element?event.target:null;if(!target)return;let input=target instanceof HTMLInputElement?target:null;if(!input){const field=target.closest('label.field,.native-picker-field');input=field?.querySelector('input[type="date"],input[type="datetime-local"],input[type="month"],input[type="time"]') as HTMLInputElement|null}if(!input||!['date','datetime-local','month','time'].includes(input.type)||input.disabled||input.readOnly)return;input.focus();try{input.showPicker?.()}catch{}};document.addEventListener('click',openPicker);return()=>document.removeEventListener('click',openPicker)},[]);
  const mutate=async(path:string,method:string,data?:any)=>{try{
    const r=await api(path,method,data,session.csrf);
    // The server has committed the write. Refresh lists in the background instead
    // of keeping the editor open until unrelated active queries finish.
    void client.invalidateQueries();
    const verb=method.toUpperCase(),root=path.split(/[/?]/)[0],labels:Record<string,string>={employees:'Employee',users:'User',company:'Company',organization:'Record',leave:'Request',expenses:'Expense',travel:'Travel request',assets:'Asset',documents:'Document',support:'Support ticket',subscription:'Subscription',payroll:'Payroll',attendance:'Attendance',recruitment:'Recruitment record',goals:'Goal',courses:'Training record',devices:'Device',plans:'Plan',companies:'Company',leads:'Lead',invoices:'Invoice',payments:'Payment'};
    const noun=labels[root]??'Record';
    const nested=path.split('/').length>1;
    const message=verb==='DELETE'?noun+' deleted.':verb==='POST'?(nested?'Action completed.':noun+' added.'):verb==='PATCH'||verb==='PUT'?noun+' updated.':'Done.';
    if(path.startsWith('subscription/gateway-')&&r?.status==='PAID')window.dispatchEvent(new Event('tcw-subscription-updated'));
    notify(message);return r;
  }catch(e:any){if(!(e instanceof FieldValidationError)||!document.activeElement?.closest('.record-form'))notify(e.message,true);throw e;}};
  return <QueryClientProvider client={client}><Context.Provider value={{session,can:(r:string,a='VIEW')=>(r==='self'||session.user.permissions.includes(`${r}:${a}`))&&(session.user.scope!=='TENANT'||planAllowsResource(session.company?.plan,r))&&!(session.user.scope==='TENANT'&&!session.proxy&&billingLimited(session.company)&&billingPermissionBlocked(r,a)),notify,mutate,currency:session.company?.currency??'INR'}}>{children}{!session.user.roleOnboarding&&<LiveDataStatus client={client}/>}{toast&&<div role={toast.error?'alert':'status'} className={'toast '+(toast.error?'error':'')}>{toast.error?<AlertCircle size={19}/>:<Check size={19}/>}<span>{toast.text}</span><button aria-label="Dismiss notification" onClick={()=>setToast(null)}><X size={16}/></button></div>}</Context.Provider></QueryClientProvider>;
}
export function useData(path:string,enabled=true,refetchInterval?:number|false){const interval=refetchInterval===undefined?liveRefreshInterval(path):refetchInterval;return useQuery<Row>({queryKey:[path],queryFn:()=>api(path),enabled,refetchInterval:enabled?interval:false,refetchIntervalInBackground:false,refetchOnWindowFocus:true,refetchOnReconnect:true});}
export function Loading(){return <ScopedLoading/>}
export function Failure({error,retry}:{error:Error;retry?:()=>void}){return <div className="empty error-state" role="alert"><AlertCircle aria-hidden="true"/><h3>Unable to load this view</h3><p>{error.message}</p>{retry&&<button className="btn secondary" onClick={retry}>Try again</button>}</div>}
export function Empty({title='Nothing here yet',description,action}:{title?:string;description?:string;action?:React.ReactNode}){return <div className="empty"><span className="empty-icon"><Inbox size={26}/></span><h3>{title}</h3>{description&&<p>{description}</p>}{action}</div>}
export function Badge({value}:{value:any}){const str=String(value??'—'),label=str==='HALF_DAY'?'Half Day':['INSUFFICIENT_HOURS','SHORT_HOURS'].includes(str)?'Insufficient Time':str==='NOT_CLOCKED_IN'?'Not Checked In':readable(str.toLowerCase());return <span className={'badge '+(['ACTIVE','PRESENT','APPROVED','PAID','COMPLETED','HIRED','WON','AVAILABLE','WORKING','CONNECTED','ONLINE','LOCKED','RESOLVED','INFO','CLEAR','OPEN','PAID_LEAVE','CONTACTED','INTERESTED','CONVERTED','HOLIDAY','WEEK_OFF','LOW'].includes(str)?'green':['PENDING','TRIAL','REVIEW','PROBATION','MEETING','PART_PAID','IN_PROGRESS','AWAITING_CONNECTION','DEGRADED','WARN','NORMAL','HIGH','FOLLOW_UP','NO_ANSWER','HALF_DAY','SHORT_HOURS','INSUFFICIENT_HOURS','NOT_CLOCKED_IN'].includes(str)?'amber':['REJECTED','ABSENT','SUSPENDED','EXPIRED','ARCHIVED','OVERDUE','MISSING_PUNCH','LOST','OFFLINE','ERROR','URGENT','CALL_DUE','NOT_INTERESTED'].includes(str)?'red':'blue')}>{label}</span>}
export const displayDate=(v:any)=>v?new Date(v).toLocaleDateString(hrFormatLocale(),{day:'numeric',month:'short',year:'numeric'}):'—';
export const currencyValue=(v:number,currency='INR')=>new Intl.NumberFormat(hrFormatLocale(),{style:'currency',currency,maximumFractionDigits:2}).format((v??0)/100);
export function Avatar({name,large=false,src}:{name:string;large?:boolean;src?:string|null}){const tones=['#e4edff','#dff4ee','#f4e9ff','#fff0da'],photo=avatarPhotoSrc(src),initials=avatarInitials(name);return <span className={'avatar '+(large?'large':'')+(photo?' has-photo':'')} style={{background:tones[(String(name??'').charCodeAt(0)||0)%4]}}><span className="avatar-initials" aria-hidden={!!photo}>{initials}</span>{photo&&<img src={photo} alt={name+' profile photo'} onError={e=>{e.currentTarget.style.display='none'}}/>}</span>}
export function Modal({title,children,onClose,wide=false,className=''}:{title:string;children:React.ReactNode;onClose:()=>void;wide?:boolean;className?:string}){
  const ref=useRef<HTMLDialogElement>(null);
  const titleId=useId();
  useEffect(()=>{const d=ref.current;if(!d)return;d.showModal();const unlock=lockBackgroundScroll();return()=>{if(d.open)d.close();unlock()}},[]);
  return <dialog ref={ref} className={'modal '+(wide?'wide':'')+' '+className} aria-modal="true" aria-labelledby={titleId} onCancel={e=>{e.preventDefault();onClose()}} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();onClose()}}} onClick={e=>{if(e.target!==ref.current)return;const rect=e.currentTarget.getBoundingClientRect();if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)onClose()}}><div className="modal-head"><h2 id={titleId} data-ui-verbatim={title.includes(' · ')||/^Close .+\?$/.test(title)||/ permissions$/.test(title)?'true':undefined}>{title}</h2><button className="icon-button" type="button" aria-label="Close dialog" onClick={onClose}><X size={20}/></button></div><div className="tcw-modal-content"><LocalLoadingScope>{children}</LocalLoadingScope></div></dialog>;
}
function Choice({field,value,onChange,invalid}:{field:Field;value:any;onChange:(v:any)=>void;invalid?:boolean}){
 const source=field.source&&!field.choices?field.source+(field.source.includes('?')?'&':'?')+'pageSize=500':'';
 const data=useData(source,!!source);
 const options=field.choices??(field.source?(data.data?.items??[]).map((r:Row)=>({value:field.sourceValue==='name'?String(r.name??r.title??r.number??''):String(r.id),label:r.firstName?`${r.firstName} ${r.lastName} · ${r.employeeCode}`:r.name??r.title??r.number})):field.options?.map(v=>({value:v,label:v==='INSUFFICIENT_HOURS'?'Insufficient Time':readable(v.toLowerCase())})))??[];
 const loading=!!source&&data.isLoading;
 return <select id={'field-'+field.key} required={field.required} value={value??''} onChange={e=>onChange(e.target.value)} disabled={loading} aria-invalid={!!invalid} aria-describedby={invalid?'field-error-'+field.key:undefined}>
  <option value="">{loading?'Loading…':source&&data.isError?'Unable to load options':field.emptyLabel??('Select '+field.label.toLowerCase())}</option>
  {value&&!loading&&!options.some((option:{value:string})=>option.value===value)&&<option value={value}>{field.currentLabel??(!field.source||field.sourceValue==='name'?value:'Current assignment (unavailable)')}</option>}
  {options.map((option:{value:string;label:string},index:number)=><option key={option.value+':'+index} value={option.value}>{option.label}</option>)}
 </select>;
}
function Time12Field({id,value,onChange}:{id:string;value:any;onChange:(value:string)=>void}){
 const[open,setOpen]=useState(false);const raw=String(value??'');
 const toDisplay=(v:string)=>{
  if(!/^\d{2}:\d{2}$/.test(v))return '';
  const[h,m]=v.split(':').map(Number);if(h<0||h>23||m<0||m>59)return '';
  const period=h>=12?'PM':'AM',hour=((h+11)%12)+1;
  return `${String(hour).padStart(2,'0')}:${String(m).padStart(2,'0')} ${period}`;
 };
 const parse=(v:string)=>{
  const clean=v.trim().toUpperCase().replace(/\s+/g,' ');
  let match=/^(\d{1,2}):(\d{2})\s*(AM|PM)$/.exec(clean);
  if(match){
   let h=Number(match[1]),m=Number(match[2]);if(h<1||h>12||m<0||m>59)return null;
   h%=12;if(match[3]==='PM')h+=12;return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
  }
  match=/^(\d{1,2}):(\d{2})$/.exec(clean);
  if(match){const h=Number(match[1]),m=Number(match[2]);if(h<0||h>23||m<0||m>59)return null;return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;}
  return null;
 };
 const formatted=toDisplay(raw),base=/^\d{2}:\d{2}$/.test(raw)?raw:'09:00',parts=base.split(':').map(Number),baseHour24=parts[0],baseMinute=parts[1],pickerHour=((baseHour24+11)%12)+1,pickerPeriod:('AM'|'PM')=baseHour24>=12?'PM':'AM';
 const[draft,setDraft]=useState(formatted);useEffect(()=>setDraft(formatted),[formatted]);
 const apply=(next:string,final=false)=>{
  const clean=next.replace(/[^0-9aApPmM:\s]/g,'').slice(0,11);setDraft(clean);
  if(!clean.trim()){onChange('');return;}
  const parsed=parse(clean);if(parsed){onChange(parsed);if(final)setDraft(toDisplay(parsed));}else if(final)setDraft(formatted);
 };
 const choose=(hour:number,minute:number,period:'AM'|'PM')=>{
  let h=hour%12;if(period==='PM')h+=12;const next=`${String(h).padStart(2,'0')}:${String(minute).padStart(2,'0')}`;onChange(next);setDraft(toDisplay(next));
 };
 return <div className={'time12-field time12-manual '+(open?'open':'')} onBlur={e=>{const next=e.relatedTarget as Node|null;if(next&&e.currentTarget.contains(next))return;setOpen(false)}}>
  <Clock3 size={17}/>
  <input id={id} type="text" inputMode="text" autoComplete="off" spellCheck={false} placeholder="08:30 AM" value={draft} onChange={e=>apply(e.target.value)} onBlur={()=>apply(draft,true)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();apply(draft,true);e.currentTarget.blur()}}}/>
  <span className="time12-dropdown-button" role="button" tabIndex={0} aria-label="Open time picker" aria-expanded={open} onMouseDown={e=>e.preventDefault()} onClick={()=>setOpen(v=>!v)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setOpen(v=>!v)}}}><ChevronRight size={16} className="time12-chevron"/></span>
  {open&&<div className="time12-popover time12-clean-popover">
   <div className="time12-grid">
    <div><span>Hour</span><select value={pickerHour} onChange={e=>choose(Number(e.target.value),baseMinute,pickerPeriod)}>{Array.from({length:12},(_,i)=>i+1).map(v=><option key={v} value={v}>{String(v).padStart(2,'0')}</option>)}</select></div>
    <div><span>Minute</span><select value={baseMinute} onChange={e=>choose(pickerHour,Number(e.target.value),pickerPeriod)}>{Array.from({length:60},(_,i)=>i).map(v=><option key={v} value={v}>{String(v).padStart(2,'0')}</option>)}</select></div>
    <div><span>AM / PM</span><select value={pickerPeriod} onChange={e=>choose(pickerHour,baseMinute,e.target.value as 'AM'|'PM')}><option>AM</option><option>PM</option></select></div>
   </div>
  </div>}
 </div>;
}
function DurationField({id,value,onChange}:{id:string;value:any;onChange:(value:number)=>void}){
 const total=Math.max(0,Number(value??0));
 const formatted=`${String(Math.floor(total/60)).padStart(2,'0')}:${String(total%60).padStart(2,'0')}`;
 const [draft,setDraft]=useState(formatted);
 useEffect(()=>setDraft(formatted),[formatted]);
 const commit=()=>{
  const match=/^(\d{1,3}):([0-5]\d)$/.exec(draft.trim());
  if(!match){setDraft(formatted);return;}
  const minutes=Number(match[1])*60+Number(match[2]);
  onChange(minutes);
  setDraft(`${String(Number(match[1])).padStart(2,'0')}:${match[2]}`);
 };
 return <div className="duration-clock-field duration-clock-manual"><Clock3 size={18}/><input id={id} type="text" inputMode="numeric" aria-description="Enter duration as hours colon minutes, for example 08:30" placeholder="HH:MM" pattern="[0-9]{1,3}:[0-5][0-9]" value={draft} onChange={e=>setDraft(e.target.value)} onBlur={commit} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();commit();e.currentTarget.blur()}}}/><span className="duration-clock-unit">HH:MM</span></div>;
}

const getPath=(obj:any,path:string)=>path.split('.').reduce((v,k)=>v?.[k],obj);
const setPath=(obj:any,path:string,value:any)=>{const keys=path.split('.');let cur=obj;for(let i=0;i<keys.length-1;i++){cur[keys[i]]=cur[keys[i]]&&typeof cur[keys[i]]==='object'?cur[keys[i]]:{};cur=cur[keys[i]];}cur[keys[keys.length-1]]=value;};
export function RecordForm({fields,initial,onSave,onCancel,submit='Save changes',fieldFilter,formClassName='',sections,formId,hideActions=false,onBusyChange,renderControl }:{fields:Field[];initial?:Row;onSave:(data:Row)=>Promise<any>;onCancel:()=>void;submit?:string|((values:Row)=>string);fieldFilter?:(field:Field,values:Row)=>boolean;formClassName?:string;formId?:string;hideActions?:boolean;onBusyChange?:(busy:boolean)=>void;renderControl?:(field:Field,value:any,onChange:(value:any)=>void)=>React.ReactNode;sections?:{id?:string;title:string;description?:string;keys:string[]}[]}){
 const[values,setValues]=useState<Row>(()=>Object.fromEntries(fields.map(f=>{let v=getPath(initial,f.key)??f.default??(f.type==='checkbox'?false:'');if(v&&f.type==='date')v=String(v).slice(0,10);if(v&&f.type==='datetime-local')v=new Date(new Date(v).getTime()-new Date(v).getTimezoneOffset()*60000).toISOString().slice(0,16);if(f.type==='money'&&v!=='')v=Number(v)/100;if(f.type==='time'&&v!=='')v=`${String(Math.floor(Number(v)/60)).padStart(2,'0')}:${String(Number(v)%60).padStart(2,'0')}`;if(f.type==='lines'&&Array.isArray(v))v=v.join('\n');return [f.key,v];})));
 const[busy,setBusy]=useState(false),[error,setError]=useState(''),[fieldErrors,setFieldErrors]=useState<FieldErrors>({});
 useEffect(()=>{onBusyChange?.(busy)},[busy,onBusyChange]);
 const saving=useRef(false);
 const visibleFields=fields.filter(f=>!fieldFilter||fieldFilter(f,values));
 async function save(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(saving.current)return;
  const form=e.currentTarget,invalid=nativeFieldErrors(form);
  setError('');setFieldErrors(invalid);
  if(Object.keys(invalid).length){focusFormError(form,invalid);return;}
  saving.current=true;setBusy(true);try{
  const body:Row={};for(const f of visibleFields){let v=values[f.key];if(f.type==='checkbox')v=!!v;else if(v===''||v===undefined){if(f.required)throw new FieldValidationError({[f.key]:`${f.label} is required.`});if(f.key.startsWith('personal.'))v='';else if(f.type==='select'||['date','datetime-local','money','time','hours','duration'].includes(f.type??'')){v=null;}else v='';}else if(f.type==='money')v=Math.round(Number(v)*100);else if(f.type==='number'||f.type==='hours')v=Number(v);else if(f.type==='datetime-local')v=new Date(v).toISOString();else if(f.type==='time'){const[h,m]=v.split(':').map(Number);v=h*60+m;}else if(f.type==='lines')v=v.split('\n').map((s:string)=>s.trim()).filter(Boolean);setPath(body,f.key,v);}
  await onSave(body);
 }catch(e:any){
  const errors=visibleFieldErrors(form,e);
  if(Object.keys(errors).length){setFieldErrors(errors);focusFormError(form,errors);}
  else setError(e.message);
 }finally{saving.current=false;setBusy(false)}}
 const submitLabel=typeof submit==='function'?submit(values):submit;
 const renderField=(f:Field)=>{
 const custom=renderControl?.(f,values[f.key],value=>setValues(previous=>({...previous,[f.key]:value})));
 if(custom!=null)return <div key={f.key} className="field span-two employee-photo-control" data-invalid={!!fieldErrors[f.key]}><span>{f.label}</span>{custom}{fieldErrors[f.key]?<small className="field-validation-message" role="alert">{fieldErrors[f.key]}</small>:f.hint&&<small>{f.hint}</small>}</div>;
 return <label key={f.key} className={'field '+(['textarea','lines'].includes(f.type??'')?'span-two ':'')+(f.type==='checkbox'?'checkbox-field ':'')+(f.type==='date'?'date-field ':'')} htmlFor={'field-'+f.key} data-invalid={!!fieldErrors[f.key]}><span>{f.label}{f.required&&f.type!=='checkbox'&&<i> *</i>}</span>{f.type==='select'?<Choice field={f} invalid={!!fieldErrors[f.key]} value={values[f.key]} onChange={v=>setValues({...values,[f.key]:v})}/>:f.type==='textarea'||f.type==='lines'?<textarea id={'field-'+f.key} required={f.required} value={values[f.key]} rows={4} onChange={e=>setValues({...values,[f.key]:e.target.value})}/>:f.type==='checkbox'?<span className="form-switch-row"><span className="form-switch-copy"><strong>{values[f.key]?'Yes':'No'}</strong><small>{f.hint??(values[f.key]?'Enabled':'Disabled')}</small></span><input id={'field-'+f.key} className="form-switch-input" type="checkbox" checked={!!values[f.key]} onChange={e=>setValues({...values,[f.key]:e.target.checked})}/><span className="form-switch-ui" aria-hidden="true"><span/></span></span>:f.type==='time'?<Time12Field id={'field-'+f.key} value={values[f.key]} onChange={v=>setValues({...values,[f.key]:v})}/>:f.type==='duration'?<DurationField id={'field-'+f.key} value={values[f.key]} onChange={v=>setValues({...values,[f.key]:v})}/>:f.type==='password'?<PasswordField aria-invalid={!!fieldErrors[f.key]} aria-describedby={fieldErrors[f.key]?'field-error-'+f.key:undefined} id={'field-'+f.key} required={f.required} minLength={f.key==='currentPassword'?undefined:8} maxLength={128} autoComplete={f.key==='currentPassword'?'current-password':'new-password'} value={values[f.key]} onChange={e=>setValues({...values,[f.key]:e.target.value})}/>:f.type==='image'?<div className="image-field">{values[f.key]?<img src={values[f.key]} alt={f.label+' preview'}/>:<span>No photo</span>}<div><label className="btn secondary small">Choose photo<input id={'field-'+f.key} className="sr-only" type="file" accept="image/png,image/jpeg" onChange={e=>{const file=e.target.files?.[0];if(!file)return;if(file.size>5*1024*1024){setError('Choose a PNG or JPEG photo up to 5 MB.');return;}const reader=new FileReader();reader.onload=()=>setValues({...values,[f.key]:String(reader.result)});reader.readAsDataURL(file)}}/></label>{values[f.key]&&<button type="button" className="btn secondary small" onClick={()=>setValues({...values,[f.key]:''})}>Remove photo</button>}</div></div>:<input id={'field-'+f.key} aria-invalid={!!fieldErrors[f.key]} aria-describedby={fieldErrors[f.key]?'field-error-'+f.key:undefined} type={['money','hours'].includes(f.type??'')?'number':f.type??'text'} required={f.required} min={f.min} max={f.max} step={['money','number','hours'].includes(f.type??'')?'any':undefined} value={values[f.key]} onClick={f.type==='date'||f.type==='datetime-local'||f.type==='month'?e=>{try{(e.currentTarget as HTMLInputElement).showPicker?.()}catch{}}:undefined} onChange={e=>{let next=e.target.value;if(f.key==='name'&&!/[A-Za-zÀ-ÖØ-öø-ÿ]/.test(next))next=next.replace(/[0-9]/g,'');setValues({...values,[f.key]:next})}} autoComplete="off"/>} {fieldErrors[f.key]?<small id={'field-error-'+f.key} className="field-validation-message" role="alert">{fieldErrors[f.key]}</small>:f.hint&&f.type!=='checkbox'&&<small>{f.hint}</small>}</label>;
 };
 const groups=sections?.map(section=>({...section,fields:visibleFields.filter(f=>section.keys.includes(f.key))})).filter(section=>section.fields.length);
 const ungrouped=visibleFields.filter(f=>!sections?.some(section=>section.keys.includes(f.key)));
 return <form id={formId} noValidate onSubmit={save} onChange={event=>{
  const input=event.target;
  if(input.id.startsWith('field-')){
   const key=input.id.slice(6);
   if(fieldErrors[key])setFieldErrors(previous=>{const next={...previous};delete next[key];return next;});
  }
 }} className={'record-form '+formClassName}>{groups?<div className="record-form-fields">{groups.map((section,i)=><fieldset id={section.id} className="record-form-section" key={section.title}><legend><span>{String(i+1).padStart(2,'0')}</span>{section.title}</legend>{section.description&&<p>{section.description}</p>}<div className="form-grid">{section.fields.map(renderField)}</div></fieldset>)}{ungrouped.length>0&&<div className="form-grid">{ungrouped.map(renderField)}</div>}</div>:<div className="form-grid">{visibleFields.map(renderField)}</div>}{error&&<p className="form-error" role="alert">{error}</p>}{!hideActions&&<div className="form-actions-end"><button type="button" className="btn secondary" onClick={onCancel}>Cancel</button><button className="btn primary" disabled={busy}>{busy?<><LoaderCircle size={17} className="spin"/>Saving…</>:submitLabel}</button></div>}</form>;
}
export function Confirm({title,description,onConfirm,onClose,className=''}:{title:string;description:string;onConfirm:()=>Promise<any>;onClose:()=>void;className?:string}){const[busy,setBusy]=useState(false),[error,setError]=useState('');return <Modal title={title} onClose={onClose} className={className}><div className="modal-body"><p>{description}</p>{error&&<p role="alert" className="form-error">{error}</p>}<div className="form-footer"><button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn danger" disabled={busy} onClick={async()=>{setBusy(true);try{await onConfirm();onClose()}catch(e:any){setError(e.message)}finally{setBusy(false)}}}>{busy?'Working…':'Confirm'}</button></div></div></Modal>}
export function PageTitle({title,children}:{title:string;children?:React.ReactNode}){return <div className="page-title"><div><h1>{title}</h1></div>{children&&<div className="title-actions">{children}</div>}</div>}
export function Stat({label,value,detail,icon}:{label:string;value:React.ReactNode;detail?:string;icon?:React.ReactNode}){return <div className="stat"><div className="stat-label">{label}<span>{icon}</span></div><strong>{value}</strong>{detail&&<small>{detail}</small>}</div>}
export function Table({columns,rows,cell,actions,pagination=true,ariaLabel,mobileLabels,mobileCardLabels,mobileEmpty}:{columns:string[];rows:Row[];cell?:(r:Row,k:string)=>React.ReactNode;actions?:(r:Row)=>React.ReactNode;pagination?:boolean;ariaLabel?:string;mobileLabels?:Record<string,string>;mobileCardLabels?:Record<string,string>;mobileEmpty?:string}){
 const [page,setPage]=useState(1),[size,setSize]=useState(25),pages=Math.max(1,Math.ceil(rows.length/size)),current=Math.min(page,pages),start=(current-1)*size;
 useEffect(()=>setPage(1),[rows.length,size]);
 return <><div className="table-scroll"><table className={mobileCardLabels?'hr-responsive-table':undefined} aria-label={ariaLabel} role={(mobileLabels||mobileCardLabels)?'table':undefined}><thead role={(mobileLabels||mobileCardLabels)?'rowgroup':undefined}><tr role={(mobileLabels||mobileCardLabels)?'row':undefined}>{columns.map(k=><th scope="col" role={(mobileLabels||mobileCardLabels)?'columnheader':undefined} key={k} className={'col-'+k}>{readable(k.replace('Id',''))}</th>)}{actions&&<th scope="col" role={(mobileLabels||mobileCardLabels)?'columnheader':undefined} className="align-right col-actions">Actions</th>}</tr></thead><tbody role={(mobileLabels||mobileCardLabels)?'rowgroup':undefined}>{rows.map((r,index)=><tr role={(mobileLabels||mobileCardLabels)?'row':undefined} key={r.id??index} className={pagination&&(index<start||index>=start+size)?'table-page-hidden':undefined}>{columns.map(k=><td role={(mobileLabels||mobileCardLabels)?'cell':undefined} key={k} className={'col-'+k}>{mobileLabels?.[k]&&<span className="users-roles-mobile-label">{mobileLabels[k]}</span>}{mobileCardLabels?.[k]&&<span className="hr-mobile-cell-label">{mobileCardLabels[k]}</span>}{cell?.(r,k)??String(r[k]??'—')}</td>)}{actions&&<td role={(mobileLabels||mobileCardLabels)?'cell':undefined} className="row-actions col-actions">{actions(r)}</td>}</tr>)}</tbody></table>{mobileEmpty&&!rows.length&&<p className="hr-mobile-empty-table">{mobileEmpty}</p>}</div>{pagination&&rows.length>25&&<nav className="shared-pagination no-print" aria-label="Table pagination"><span>{start+1}–{Math.min(start+size,rows.length)} of {rows.length} records</span><div><label>Rows <select aria-label="Rows per page" value={size} onChange={e=>setSize(Number(e.target.value))}>{[25,50,100].map(n=><option key={n} value={n}>{n}</option>)}</select></label><button className="btn secondary small" disabled={current===1} onClick={()=>setPage(current-1)} aria-label="Previous table page">Previous</button><span>Page {current} of {pages}</span><button className="btn secondary small" disabled={current===pages} onClick={()=>setPage(current+1)} aria-label="Next table page">Next</button></div></nav>}</>;
}
