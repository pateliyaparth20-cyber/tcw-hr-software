'use client';
import {focusFormError,showInlineFormErrors,trackNativeValidation,visibleFieldErrors} from './form-validation';
import {PasswordField} from './password-field';
import {RoleOnboarding} from './role-onboarding';
import {PlanExpiryNotice,WorkspaceNotices} from './workspace-notices';
import {CloudDrive,CloudDriveComingSoon} from './cloud-drive';
import {NavigationDock,useNavigationAppearance} from './workspace-navigation';
import {QuickActions} from './quick-actions';
import {LoadingBoundary,WorkspaceLoading} from './loading-boundary';
import {billingLimited,employeePlanExpired,employeePlanExpiredCode,employeePlanExpiredMessage} from '../billing-access';
import {planAllowsResource,planAccessMessage} from '../plan-access';
import {SalesPipeline} from './sales-pipeline';
import {SubscriptionPlans} from './subscription-plans';
import './dashboard-shell.css';
import {lockBackgroundScroll} from './overlay-scroll';
import {ApprovalSettings} from './hr-operations';
import React,{useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {useRouter,useSearchParams} from 'next/navigation';
import {workspaceReturnPath,workspaceSignInPath} from '../navigation-state';
import {useProductLogo} from './product-logo';
import {sidebarPositionKey,readSidebarState} from '../sidebar-position';
import {sidebarSessionStorage,useSidebarPosition} from './use-sidebar-position';
import {useQueryClient} from '@tanstack/react-query';
import {io} from 'socket.io-client';
import {LayoutDashboard,Users,Building2,CalendarDays,Clock3,Monitor,Activity,CalendarClock,Wallet,Briefcase,Target,GraduationCap,Package,Receipt,Plane,Files,DoorOpen,BarChart3,Headphones,Settings,ShieldCheck,ScrollText,Bell,ChevronDown,ChevronRight,Ellipsis,PanelLeft,LogOut,Layers,TrendingUp,CreditCard,Server,LockKeyhole,ArrowRight,Command,X,PhoneCall,Send,RefreshCw,AlertTriangle,CheckCircle2,UserCircle,History,Trash2,Plus,UserCheck,UserRound,FileText} from 'lucide-react';
import {adminNavigation,navigation,employeeNavigation,modules,Row,readable} from './config';
import {api,Providers,useApp,useData,Avatar,Modal,Session,Empty,Loading,Failure,Badge,BrandLogo,LogoImage,TCW_PRODUCT_LOGO,notificationTarget,currencyValue,displayDate,getLocalSessionToken,getLocalSessionSnapshot,takeFreshLoginSession,prefetchDashboard,saveLocalSessionSnapshot,clearLocalSessionState,isLocalBrowser} from './core';
import {PerformanceDashboard} from './performance';
import {ModulePage,Organization,Recruitment,LeavePage} from './modules';
import {PeopleDirectory} from './people';
import {TrialsPage} from './trials';
import {Dashboard} from './dashboard';
import {AttendancePage,PayrollPage,CalendarPage,WorkforcePage} from './workflows';
import {FieldWorkPage,EmployeeFieldTracker} from './field-work';
import {DeviceManagement} from './device-management';

import {CompanySettings,CompanySettingsWorkspace,UsersPage,SecurityPage,ReportsPage,SystemPage,NotificationsPage,MyProfilePage,PlatformProfilePage,PlatformSettingsPage,SoftwareUpdatePage} from './settings';
import {SupportPage} from './support';
import {MEGHNA_AVATAR} from './meghna-avatar';
import './auth-design.css';
import {LogoutDialog} from './logout-dialog';
import {OtpCode,OtpDialog,OtpDeliveryStatus,maskedOtpContact} from './otp-verification';
import './auth-welcome.css';
import './employee-layout.css';
import './sidebar-brand.css';
import './workspace-layout.css';
import './module-polish.css';
const icons:Record<string,any>={'field-work':Briefcase,dashboard:LayoutDashboard,employees:Users,organization:Building2,calendar:CalendarDays,attendance:Clock3,devices:Monitor,workforce:Activity,leave:CalendarClock,payroll:Wallet,recruitment:Briefcase,goals:Target,courses:GraduationCap,assets:Package,expenses:Receipt,travel:Plane,documents:Files,'cloud-drive':Files,exit:DoorOpen,reports:BarChart3,support:Headphones,settings:Settings,users:ShieldCheck,audit:ScrollText,security:LockKeyhole,companies:Building2,trials:PhoneCall,plans:Layers,leads:TrendingUp,invoices:Receipt,payments:CreditCard,system:Server,profile:UserCircle,subscription:CreditCard,'software-update':RefreshCw};

const HR_PORTAL_HOST='hr.techcyberwarrior.in';
const EMPLOYEE_PORTAL_HOST='employee.techcyberwarrior.in';
function currentPortalHost(){if(typeof window==='undefined')return '';try{return window.location.hostname.toLowerCase()}catch{return ''}}
function isHrPortalHost(){return currentPortalHost()===HR_PORTAL_HOST}
function isEmployeePortalHost(){const host=currentPortalHost();return host===EMPLOYEE_PORTAL_HOST||host.includes('employee')}
function portalLoginUrl(portal:'HR'|'EMPLOYEE',companyCode='',user=''){
 const url=new URL('/login',portal==='EMPLOYEE'?'https://'+EMPLOYEE_PORTAL_HOST:'https://'+HR_PORTAL_HOST);
 if(companyCode.trim())url.searchParams.set('companyCode',companyCode.trim().toUpperCase());
 if(user.trim())url.searchParams.set('user',user.trim());
 return url.toString();
}
function isEmployeeNativeApp(){if(typeof window==='undefined')return false;try{const bridge=(window as any).TCWNative;return bridge?.isEmployeeApp?.()===true||bridge?.getAppMode?.()==='EMPLOYEE'||isEmployeePortalHost()}catch{return false}}
function companyCodeStorageKey(){return `tcw_company_code_${isEmployeePortalHost()?'employee':'hr'}`}
export function Portal({session,page}:{session:Session;page:string}){
 const onboarding=session.user.roleOnboarding;
 return <Providers session={session}>{onboarding==='contacts'?<RoleOnboarding key={session.user.id} onVerified={()=>window.dispatchEvent(new Event('tcw-profile-updated'))}/>:onboarding==='password'?<FirstPasswordChange/>:<Shell key={`${session.user.scope}:${session.company?.id??'platform'}:${session.user.id}`} page={page}/>}</Providers>;
}
export function ProtectedPortal({scope,page}:{scope:'TENANT'|'PLATFORM'|'ANY';page:string}){
 const router=useRouter();
 const[session,setSession]=useState<Session|null>(null),[error,setError]=useState(''),[checking,setChecking]=useState(true),[attempt,setAttempt]=useState(0);
 const employeeLocked=useRef(false);
 useEffect(()=>{
  const lock=()=>{
   employeeLocked.current=true;
   setSession(null);
   setChecking(false);
   setError(employeePlanExpiredMessage);
  };
  window.addEventListener('tcw-employee-plan-expired',lock);
  return()=>window.removeEventListener('tcw-employee-plan-expired',lock);
 },[]);
 const employeeExpiry=session?.user.role==='EMPLOYEE'&&session.company?.expiresAt;
 useEffect(()=>{
  if(!employeeExpiry)return;
  const deadline=new Date(employeeExpiry).getTime();
  if(!Number.isFinite(deadline))return;
  let timer:ReturnType<typeof setTimeout>;
  const check=()=>{
   const remaining=deadline-Date.now();
   if(remaining>0){timer=setTimeout(check,Math.min(remaining,2_147_483_647));return;}
   employeeLocked.current=true;
   setSession(null);
   setChecking(true);
   setAttempt(value=>value+1);
  };
  check();
  return()=>clearTimeout(timer);
 },[employeeExpiry]);
 useEffect(()=>{const refresh=()=>setAttempt(n=>n+1);const events=['tcw-subscription-updated','tcw-profile-updated','focus'];events.forEach(event=>window.addEventListener(event,refresh));return()=>events.forEach(event=>window.removeEventListener(event,refresh))},[]);
 useEffect(()=>{let active=true;let slowTimer:ReturnType<typeof setTimeout>|undefined;
  const activeKey=`tcw_active_window_${scope.toLowerCase()}`,rememberKey=`tcw_remember_${scope.toLowerCase()}`;
  let windowActive=false,remembered=false;
  try{windowActive=window.sessionStorage.getItem(activeKey)==='1';remembered=!!window.localStorage.getItem(rememberKey)}catch{}
  if(!windowActive&&!remembered&&!isLocalBrowser()&&new URLSearchParams(window.location.search).get('proxy')!=='1'){clearLocalSessionState();setSession(null);setChecking(false);router.replace(workspaceSignInPath(scope,window.location.pathname+window.location.search));return()=>{active=false};}
  const fresh=takeFreshLoginSession(scope);
  const snapshot=fresh??getLocalSessionSnapshot(scope);
  const cached=!employeeLocked.current&&snapshot&&!employeePlanExpired(snapshot.user.role,snapshot.company)?snapshot:null;
  const localToken=getLocalSessionToken();
  if(cached&&scope==='TENANT'&&isHrPortalHost()&&cached.user?.role==='EMPLOYEE'){
    const companyCode=String(cached.company?.code??''),user=String(cached.user?.loginId??cached.user?.email??'');
    clearLocalSessionState();setSession(null);setChecking(false);
    void api('auth/logout','POST',{},cached.csrf).catch(()=>{}).finally(()=>{window.location.replace(portalLoginUrl('EMPLOYEE',companyCode,user))});
    return()=>{active=false};
  }
  if(cached&&scope==='TENANT'&&isEmployeePortalHost()&&cached.user?.role!=='EMPLOYEE'){
    const companyCode=String(cached.company?.code??''),user=String(cached.user?.loginId??cached.user?.email??'');
    clearLocalSessionState();setSession(null);setChecking(false);
    void api('auth/logout','POST',{},cached.csrf).catch(()=>{}).finally(()=>{window.location.replace(portalLoginUrl('HR',companyCode,user))});
    return()=>{active=false};
  }
  if(cached&&isEmployeeNativeApp()&&cached.user?.role!=='EMPLOYEE'){clearLocalSessionState();setSession(null);setChecking(false);setError('TCW Employee APK is only for Employee accounts. Use the TCW HR Software app for HR/Admin access.');return()=>{active=false};}
  if(cached){setSession(cached);setChecking(false)}
  if(fresh&&cached)return()=>{active=false};
  if(!cached&&isLocalBrowser()&&!localToken&&new URLSearchParams(window.location.search).get('proxy')!=='1'){setChecking(false);router.replace(workspaceSignInPath(scope,window.location.pathname+window.location.search));return()=>{active=false};}
  setError('');
  if(!cached){setChecking(true);const local=isLocalBrowser();slowTimer=setTimeout(()=>{if(active){setChecking(false);setError(local?'The local test server did not answer. Keep npm run demo running on the PC, then try again.':'The secure server is taking longer than expected. Please try again.')}},local?7000:18000)}
  (async()=>{try{
    let r:Session;
    try{r=await api('auth/me')}
    catch(e:any){
      if(isLocalBrowser()&&(cached||localToken)&&[401,403,502,503,504].includes(Number(e?.status??0))){await new Promise(resolve=>setTimeout(resolve,500));r=await api('auth/me')}
      else throw e;
    }
    if(!active)return;
    if(scope!=='ANY'&&r.user?.scope!==scope){clearLocalSessionState();setSession(null);setChecking(false);router.replace(workspaceSignInPath(scope,window.location.pathname+window.location.search));return;}
    if(scope==='TENANT'&&isHrPortalHost()&&r.user?.role==='EMPLOYEE'){
      const companyCode=String(r.company?.code??''),user=String(r.user?.loginId??r.user?.email??'');
      try{await api('auth/logout','POST',{},r.csrf)}catch{}
      clearLocalSessionState();setSession(null);setChecking(false);window.location.replace(portalLoginUrl('EMPLOYEE',companyCode,user));return;
    }
    if(scope==='TENANT'&&isEmployeePortalHost()&&r.user?.role!=='EMPLOYEE'){
      const companyCode=String(r.company?.code??''),user=String(r.user?.loginId??r.user?.email??'');
      try{await api('auth/logout','POST',{},r.csrf)}catch{}
      clearLocalSessionState();setSession(null);setChecking(false);window.location.replace(portalLoginUrl('HR',companyCode,user));return;
    }
    if(isEmployeeNativeApp()&&r.user?.role!=='EMPLOYEE'){try{await api('auth/logout','POST',{},r.csrf)}catch{}clearLocalSessionState();setSession(null);setError('TCW Employee APK is only for Employee accounts. Use the TCW HR Software app for HR/Admin access.');setChecking(false);return;}
    try{window.localStorage.setItem('tcw_portal_scope',String(r.user?.scope??''));window.sessionStorage.setItem(`tcw_active_window_${String(r.user?.scope??scope).toLowerCase()}`,'1')}catch{}
    if(r.proxy&&new URLSearchParams(window.location.search).has('proxy'))window.history.replaceState(null,'',window.location.pathname);
    employeeLocked.current=false;setSession(r);setError('');setChecking(false);
   }catch(e:any){
    if(!active)return;
    const status=Number(e?.status??0);
    if(e?.code===employeePlanExpiredCode){
     employeeLocked.current=true;setSession(null);setError(employeePlanExpiredMessage);setChecking(false);return;
    }
    if(cached&&![401,403].includes(status)){setChecking(false);return;}
    if(status===401){clearLocalSessionState();setSession(null);setError('');setChecking(false);router.replace(workspaceSignInPath(scope,window.location.pathname+window.location.search));return;}if(status===403){setSession(null);setError('Your access could not be verified. Please sign in again.');setChecking(false);return;}
    if(!cached){setError(e?.message??'Your session could not be verified.');setChecking(false)}
   }})();
  return()=>{active=false;if(slowTimer)clearTimeout(slowTimer)}
 },[scope,attempt,router]);
 if(session)return <Portal session={session} page={page}/>;
 if(!error)return checking?<WorkspaceLoading full/>:null;
 return <div className="auth-session-loader"><div className="auth-session-loader-card"><span className="auth-session-logo"><BrandLogo/></span>{checking&&!error&&<span className="auth-spinner"/>}<strong>{error===employeePlanExpiredMessage?'Company plan expired':error?'Unable to open workspace':'Opening your workspace'}</strong><small>{error||'Checking your secure session…'}</small>{error&&<div className="auth-session-actions"><button className="btn secondary" onClick={()=>{setError('');setChecking(true);setAttempt(v=>v+1)}}>Try again</button><button className="btn primary" onClick={()=>{clearLocalSessionState();router.replace(workspaceSignInPath(scope,window.location.pathname+window.location.search))}}>Sign in again</button></div>}</div></div>;
}
function FirstPasswordChange(){
 const{session}=useApp();const branding=useData('company/branding',session.user.scope==='TENANT'&&!session.user.roleOnboarding);
const brand=branding.data??session.company??{};const brandLogo=String(brand.logo??TCW_PRODUCT_LOGO);const brandName=String(brand.name??(session.user.scope==='TENANT'?'TCW HR Software':'Tech Cyber Warrior'));const brandColor=String(brand.primaryColor??brand.profile?.primaryColor??'#0369a1');const[currentPassword,setCurrent]=useState(''),[password,setPassword]=useState(''),[confirm,setConfirm]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function save(e:React.FormEvent){e.preventDefault();if(password!==confirm){setError('New passwords do not match.');return;}setBusy(true);setError('');try{await api('auth/change-password','POST',{currentPassword,password},session.csrf);if(session.user.role==='EMPLOYEE'){window.location.reload();return;}clearLocalSessionState();window.location.assign(session.user.scope==='PLATFORM'?'/admin-login':'/login')}catch(e:any){setError(e.message)}finally{setBusy(false)}}
 async function signOut(){setBusy(true);try{await api('auth/logout','POST',{},session.csrf)}catch{}finally{clearLocalSessionState();window.location.assign(session.user.scope==='PLATFORM'?'/admin-login':'/login')}}
 return <div className="mandatory-overlay" style={{'--primary':brandColor} as React.CSSProperties}><div className="mandatory-card"><div className="auth-text-brand first-login-brand"><LogoImage src={brandLogo} alt={brandName+' logo'} onError={e=>{e.currentTarget.src=TCW_PRODUCT_LOGO}}/><span><strong>{brandName}</strong><small>SECURE ACCOUNT SETUP</small></span></div><span className="login-eyebrow">SECURE FIRST LOGIN</span><h2>Set your own password</h2><p>Your temporary password worked. Before using HR data, create a private password for this account.</p><form className="login-form" onSubmit={save}><label>{session.user.roleOnboarding?'Current password':'Temporary password'}<PasswordField autoComplete="current-password" required value={currentPassword} onChange={e=>setCurrent(e.target.value)}/></label><label>New password<PasswordField autoComplete="new-password" required minLength={8} value={password} onChange={e=>setPassword(e.target.value)}/></label><label>Confirm new password<PasswordField autoComplete="new-password" required minLength={8} value={confirm} onChange={e=>setConfirm(e.target.value)}/></label>{error&&<p className="form-error">{error}</p>}<button className="btn primary login-submit" disabled={busy}>{busy?'Saving…':'Set password & continue'}<ArrowRight size={18}/></button><button type="button" className="btn secondary login-submit" disabled={busy} onClick={signOut}>Sign out & use another account</button></form></div></div>;
}
function SubscriptionLock({manage=false}:{manage?:boolean}){return <SubscriptionPlans manage={manage}/>;}

function Shell({page}:{page:string}){
 const{session,can,notify}=useApp();const router=useRouter();const queryClient=useQueryClient();
 const navAppearance=useNavigationAppearance();
 const[quickOpen,setQuickOpen]=useState(false),[profileMenuOpen,setProfileMenuOpen]=useState(false),[noticePopup,setNoticePopup]=useState<Row|null>(null),[noticeOpen,setNoticeOpen]=useState(false),[noticeFilter,setNoticeFilter]=useState<'all'|'unread'>('all');
 const concept=session.user.scope==='TENANT'&&session.user.role!=='EMPLOYEE';
 const primaryKeys=new Set(['dashboard','employees','organization','calendar','attendance','workforce','leave','payroll','reports']);
 const productLogo=useProductLogo();
 const sidebarKey=sidebarPositionKey(session.user.scope,session.user.id,session.company?.id);
 const[moreNav,setMoreNav]=useState(()=>concept&&!primaryKeys.has(page)||readSidebarState(sidebarSessionStorage(),sidebarKey)?.expanded===true);
 const[mobile,setMobile]=useState(false),[logoutConfirm,setLogoutConfirm]=useState(false);
 const profileMenuTrigger=useRef<HTMLButtonElement>(null);
 const closeLogout=()=>{setLogoutConfirm(false);requestAnimationFrame(()=>profileMenuTrigger.current?.focus());};
 useEffect(()=>{const closeOverlays=(event:KeyboardEvent)=>{if(event.key!=='Escape')return;setNoticeOpen(false);setNoticePopup(null);setQuickOpen(false);setMobile(false);setProfileMenuOpen(false)};document.addEventListener('keydown',closeOverlays);return()=>document.removeEventListener('keydown',closeOverlays)},[]);
 const allNavigation=session.user.scope==='PLATFORM'?adminNavigation:session.user.role==='EMPLOYEE'?employeeNavigation:navigation;
 const nav=allNavigation.map(g=>({...g,items:g.items.filter(([key, ,p])=>key!=='profile'&&can(p)&&(session.user.scope!=='TENANT'||planAllowsResource(session.company?.plan,key))&&!(session.user.role==='EMPLOYEE'&&p==='support'))})).filter(g=>g.items.length);
 const conceptNav=[{group:'Workspace',keys:['dashboard','employees','organization','calendar']},{group:'Time & work',keys:['attendance','workforce','leave']},{group:'Management',keys:['payroll','reports']}].map(g=>({group:g.group,items:nav.flatMap(s=>s.items).filter(([key])=>g.keys.includes(key)).sort((a,b)=>g.keys.indexOf(a[0])-g.keys.indexOf(b[0]))})).filter(g=>g.items.length);
 const extraNav=nav.map(g=>({...g,items:g.items.filter(([key])=>!primaryKeys.has(key)&&!['settings','security'].includes(key))})).filter(g=>g.items.length);
 const flat=nav.flatMap(g=>g.items);const current=allNavigation.flatMap(g=>g.items).find(([key])=>key===page);const navRef=useRef<HTMLElement>(null);
 const notices=useData('notifications',session.user.scope==='TENANT');
 const branding=useData('company/branding',session.user.scope==='TENANT');
 useEffect(()=>{if(session.user.scope!=='TENANT'||!branding.data)return;const mergedCompany={...(session.company??{}),...branding.data,profile:{...(session.company?.profile??{}),primaryColor:branding.data.primaryColor??session.company?.profile?.primaryColor}};saveLocalSessionSnapshot({...session,company:mergedCompany})},[branding.data,session.user.scope]);
 useEffect(()=>{if(session.user.scope!=='TENANT')return;const refresh=()=>{branding.refetch().catch(()=>{})};const timer=window.setInterval(refresh,10000);window.addEventListener('focus',refresh);return()=>{window.clearInterval(timer);window.removeEventListener('focus',refresh)}},[session.user.scope,branding.refetch]);
 const lastNoticeRef=useRef<string|null>(null);

 useEffect(()=>{if(session.user.scope!=='TENANT')return;const timer=window.setInterval(()=>notices.refetch().catch(()=>{}),30000);return()=>window.clearInterval(timer)},[session.user.scope,notices.refetch]);
 useEffect(()=>{if(session.user.scope!=='TENANT'||!notices.data)return;const latest=(notices.data.items??[]).find((row:Row)=>!row.readAt);if(!latest)return;const key='tcw-notification-popup:'+session.user.id;let alreadyShown=false;try{alreadyShown=window.sessionStorage.getItem(key)==='1';if(!alreadyShown)window.sessionStorage.setItem(key,'1')}catch{}if(!alreadyShown)setNoticePopup(latest)},[notices.data,session.user.scope,session.user.id]);
 useEffect(()=>{if(page==='notifications')setNoticePopup(null)},[page]);
 useEffect(()=>{if(session.user.scope!=='TENANT')return;const rows:Row[]=notices.data?.items??[];const latest=rows[0];if(!latest)return;const storageKey='tcw_last_status_notification:'+session.user.id;let previous=lastNoticeRef.current;try{previous=previous??window.localStorage.getItem(storageKey)}catch{}if(!previous){lastNoticeRef.current=latest.id;try{window.localStorage.setItem(storageKey,latest.id)}catch{}return;}if(previous!==latest.id){lastNoticeRef.current=latest.id;try{window.localStorage.setItem(storageKey,latest.id)}catch{};if(!(window as any).__tcwPushActive)(window as any).__tcwSystemNotify?.(String(latest.title??'TCW HR Software'),String(latest.message??''),notificationTarget(latest),'tcw-'+latest.id)}},[notices.data,session.user.scope,session.user.id]);

 useEffect(()=>{const onExpired=()=>{queryClient.clear();router.replace(workspaceSignInPath(session.user.scope,window.location.pathname+window.location.search))};window.addEventListener('tcw-session-expired',onExpired);return()=>window.removeEventListener('tcw-session-expired',onExpired)},[queryClient,router,session.user.scope]);
 useEffect(()=>{if(page==='ai')router.replace('/dashboard')},[page,router]);
 
 useEffect(()=>{if(session.user.scope==='PLATFORM'||process.env.NEXT_PUBLIC_REALTIME_ENABLED==='false')return;const localSession=getLocalSessionToken();const socket=io({path:'/socket.io',withCredentials:true,transports:['websocket','polling'],auth:localSession?{localSessionToken:localSession}:{}});socket.on('changed',()=>queryClient.invalidateQueries());return()=>{socket.disconnect()}},[queryClient,session.user.scope]);
 useEffect(()=>{if(session.user.role!=='EMPLOYEE')return;const refresh=()=>queryClient.invalidateQueries();const visible=()=>{if(document.visibilityState==='visible')refresh()};window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',visible);return()=>{window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',visible)}},[queryClient,session.user.role]);
 useEffect(()=>setMobile(false),[page]);
 useEffect(()=>{const open=()=>setMobile(true);window.addEventListener('tcw-open-navigation',open);return()=>window.removeEventListener('tcw-open-navigation',open)},[]);
 useEffect(()=>{if(concept&&(mobile||!primaryKeys.has(page)))setMoreNav(true)},[concept,mobile,page]);
 useEffect(()=>{if(!mobile)return;const unlock=lockBackgroundScroll();const onKey=(event:KeyboardEvent)=>{if(event.key==='Escape')setMobile(false)};window.addEventListener('keydown',onKey);return()=>{unlock();window.removeEventListener('keydown',onKey)}},[mobile]);
 useSidebarPosition(navRef,sidebarKey,page,moreNav,!concept||primaryKeys.has(page)||moreNav);
 async function logout(){
  if(session.user.role==='EMPLOYEE')await api('field-work/session','DELETE',{},session.csrf).catch(()=>{});
  await api('auth/logout','POST',{},session.csrf).catch(error=>{if(error?.status!==401)throw error;});
  clearLocalSessionState();
  try{window.sessionStorage.removeItem(`tcw_active_window_${session.user.scope.toLowerCase()}`)}catch{}
  queryClient.clear();router.replace(session.user.scope==='PLATFORM'?'/admin-login':'/login');
 }
 let content:React.ReactNode;
 if(current&&session.user.scope==='TENANT'&&(!planAllowsResource(session.company?.plan,current[2])||!planAllowsResource(session.company?.plan,current[0])))content=<div className="panel"><h2>Upgrade to unlock this module</h2><p>{planAccessMessage(String(session.company?.plan??'STARTER'),!planAllowsResource(session.company?.plan,current[0])?current[0]:current[2])}</p><Link className="btn primary" href="/subscription">View plans</Link></div>;
 else if(current&&!can(current[2]))content=<Empty title="Access restricted"/>;
 else if(page==='dashboard')content=<Dashboard/>;
 else if(page==='trials')content=<TrialsPage/>;
 else if(page==='leads')content=<SalesPipeline/>;
 else if(page==='organization')content=<Organization/>;
 else if(page==='recruitment')content=<Recruitment/>;
 else if(page==='goals')content=<PerformanceDashboard/>;
 else if(page==='leave')content=<LeavePage/>;
 else if(page==='attendance')content=<AttendancePage/>;
 else if(page==='devices')content=<DeviceManagement/>;
 else if(page==='payroll')content=<PayrollPage/>;
 else if(page==='calendar')content=<CalendarPage/>;
 else if(page==='field-work')content=<FieldWorkPage/>;
 else if(page==='workforce')content=<WorkforcePage/>;
 else if(page==='settings')content=session.user.scope==='PLATFORM'?<PlatformSettingsPage/>:<CompanySettingsWorkspace/>;
 else if(page==='subscription')content=<SubscriptionLock manage/>;
 else if(page==='software-update')content=<SoftwareUpdatePage/>;
 else if(page==='users')content=<UsersPage/>;
 else if(page==='security')content=<SecurityPage/>;
 else if(page==='documents')content=<CloudDrive/>;
 else if(page==='cloud-drive'&&session.user.scope==='PLATFORM')content=<CloudDriveComingSoon/>;
 else if(page==='reports')content=<ReportsPage/>;
 else if(page==='profile')content=session.user.scope==='PLATFORM'&&can('system','EDIT')?<PlatformProfilePage/>:<MyProfilePage/>;
 else if(page==='system')content=<SystemPage/>;
 else if(page==='notifications')content=<NotificationsPage/>;
 else if(page==='support')content=<SupportPage/>;
 else if(page==='employees')content=<PeopleDirectory/>;
 else if(modules[page])content=<ModulePage key={page} name={page}/>;
 else content=<Empty title="Page not found" description="Choose a workspace from the sidebar."/>;
 const isAllowed=page==='notifications'?session.user.scope==='TENANT':!!current;
 const workspaceBrand=branding.data??session.company??{};
 const primaryColor=String(workspaceBrand.primaryColor??workspaceBrand.profile?.primaryColor??'#0369a1');
 const companyLogo=String(workspaceBrand.logo||session.company?.logo||productLogo);
 const billingLocked=session.user.scope==='TENANT'&&!session.proxy&&billingLimited(workspaceBrand);
 if(billingLocked&&page==='reports')content=<Empty title="Reports require an active plan" description="Renew your plan to use reports and exports. Login, employee profiles and attendance remain available."/>;
 if(billingLocked&&['employees','payroll'].includes(page))content=<><div className="pricing-inline-note" role="status">Your plan has ended. Employee profiles and attendance remain available. Renew to process payroll, use reports or exports, or add employees.{can('company','VIEW')&&<a href="/subscription"> View plans & payment</a>}</div>{content}</>;
 const unreadNotices=notices.data?.unread ?? (notices.data?.items??[]).filter((row:Row)=>!row.readAt).length;
 const unreadBadge=unreadNotices>99?'99+':String(unreadNotices);
 const noticeRows:Row[]=notices.data?.items??[];
 const openNotificationPopover=()=>{setNoticeOpen(true);if(unreadNotices>0)api('notifications/all','PATCH',{},session.csrf).then(()=>notices.refetch()).catch(()=>{})};
 const toggleNotificationPopover=()=>{if(window.matchMedia('(hover: hover)').matches){openNotificationPopover();return;}if(noticeOpen)setNoticeOpen(false);else openNotificationPopover()};
 const openNotification=(row:Row)=>{setNoticeOpen(false);setNoticePopup(null);router.push(notificationTarget(row))};
 const visibleNoticeRows=noticeRows.filter(row=>noticeFilter==='all'||!row.readAt).slice(0,12);
 const notificationMenu=noticeOpen&&<section className="notification-popover" aria-label="Notifications" role="dialog"><header><strong>Notifications</strong><div className="notification-popover-head-actions"><div className="notification-popover-filter" role="group" aria-label="Filter notifications"><button type="button" aria-pressed={noticeFilter==='all'} className={noticeFilter==='all'?'active':''} onClick={()=>setNoticeFilter('all')}>All</button><button type="button" aria-pressed={noticeFilter==='unread'} className={noticeFilter==='unread'?'active':''} onClick={()=>setNoticeFilter('unread')}>Unread{unreadNotices>0&&<i>{unreadBadge}</i>}</button></div><button type="button" aria-label="Close notifications" onClick={()=>setNoticeOpen(false)}><X size={17}/></button></div></header><div className="notification-popover-list">{visibleNoticeRows.map((row:Row)=><button type="button" className={'notification-popover-item '+(!row.readAt?'unread':'')} key={row.id} onClick={()=>openNotification(row)}><span className="notification-popover-icon"><Bell size={16}/></span><span className="notification-popover-copy"><strong>{String(row.title??'Notification')}</strong><span>{String(row.message??'')}</span><small>{new Date(row.createdAt).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})}</small></span>{!row.readAt&&<i aria-label="Unread"/>}</button>)}{!visibleNoticeRows.length&&<p className="notification-popover-empty">{noticeFilter==='unread'?'You have no unread notifications.':'You’re all caught up. New updates will appear here.'}</p>}</div></section>;
 if(session.user.mustChangePassword)return <FirstPasswordChange/>;
 const quickMenu=quickOpen&&<QuickActions items={flat} icons={icons} onClose={()=>setQuickOpen(false)}/>;
 const notificationPopup=noticePopup&&<aside className="startup-notification-popup" role="status" aria-live="polite"><span className="startup-notification-icon"><Bell size={18}/></span><div className="startup-notification-copy"><small>NEW NOTIFICATION</small><strong>{String(noticePopup.title??'TCW HR Software')}</strong><p>{String(noticePopup.message??'')}</p><button type="button" className="startup-notification-open" onClick={()=>{setNoticePopup(null);setNoticeOpen(true)}}>View notification</button></div><button type="button" className="startup-notification-close" aria-label="Dismiss notification popup" onClick={()=>setNoticePopup(null)}><X size={17}/></button></aside>;
 if(session.user.role==='EMPLOYEE'){
  const primaryKeys=['dashboard','attendance','leave','payroll'];
  const moreItems=flat.filter(([key])=>!['dashboard','attendance','leave'].includes(key)&&!['profile','security','notifications'].includes(key));
  return <div className="employee-app-shell navigation-design" data-nav-collapsed={navAppearance.collapsed} data-nav-hovered={navAppearance.hovered} style={{'--primary':primaryColor} as React.CSSProperties}>
   <aside className="employee-desktop-sidebar" aria-label="Employee desktop workspace" onPointerEnter={e=>{if(e.pointerType==='mouse')navAppearance.setHovered(true)}} onPointerLeave={e=>{if(e.pointerType==='mouse')navAppearance.setHovered(false)}}><Link href="/dashboard" className="employee-desktop-brand"><LogoImage src={companyLogo} alt="Company logo" onError={e=>{if(!e.currentTarget.src.endsWith(TCW_PRODUCT_LOGO))e.currentTarget.src=TCW_PRODUCT_LOGO}}/><strong>{workspaceBrand.name??'TCW Employee'}</strong></Link><small className="employee-desktop-label">MY WORKSPACE</small><nav aria-label="Desktop employee sections">{flat.filter(([key])=>key!=='security').map(([key,label])=>{const Icon=icons[key]??LayoutDashboard;return <Link href={'/'+key} key={key} className={page===key?'active':''} title={label} aria-label={label}><Icon size={19}/><span>{label}</span>{key==='notifications'&&unreadNotices>0&&<span className="nav-notification-count">{unreadBadge}</span>}</Link>})}</nav><div className="employee-desktop-settings"><Link href="/profile" className="concept-settings-link" aria-label="My profile" title="My profile" aria-current={page==='profile'?'page':undefined}><UserCircle size={19}/><span>My profile</span></Link><Link href="/security" className="concept-settings-link" aria-label="My security" title="My security" aria-current={page==='security'?'page':undefined}><LockKeyhole size={19}/><span>My security</span></Link></div></aside>
   <header className="employee-app-header">
    <Link href="/dashboard" className="employee-app-brand" onClick={()=>setMobile(false)}><span><LogoImage src={companyLogo} alt={(workspaceBrand.name??'Company')+' logo'} onError={e=>{e.currentTarget.src=TCW_PRODUCT_LOGO}}/></span><div><strong>{workspaceBrand.name??session.company?.name??'TCW Employee'}</strong><small>Employee</small></div></Link>
    <nav className="employee-desktop-nav" aria-label="Employee navigation">{primaryKeys.map(key=>{const item=flat.find(([k])=>k===key);if(!item)return null;const Icon=icons[key]??LayoutDashboard;return <Link key={key} href={'/'+key} className={page===key?'active':''}><Icon size={17}/>{item[1]}</Link>})}</nav>
    <div className="employee-app-header-actions"><div className="notification-control" onPointerEnter={e=>{if(e.pointerType==='mouse')openNotificationPopover()}} onPointerLeave={e=>{if(e.pointerType==='mouse')setNoticeOpen(false)}}><button type="button" className="employee-header-icon" aria-label={unreadNotices>0?unreadBadge+" unread notifications":"Notifications"} aria-expanded={noticeOpen} onClick={toggleNotificationPopover}><Bell size={20}/>{unreadNotices>0&&<i className="notification-count-badge">{unreadBadge}</i>}</button>{notificationMenu}</div><div className="employee-profile-menu" onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setProfileMenuOpen(false)}}><button type="button" ref={profileMenuTrigger} className="employee-header-avatar" aria-label="Open profile menu" aria-haspopup="menu" aria-expanded={profileMenuOpen} onClick={()=>setProfileMenuOpen(v=>!v)}><Avatar name={session.user.name} src={session.user.avatar}/><ChevronDown size={14}/></button>{profileMenuOpen&&<div className="employee-profile-popover" role="menu"><div className="employee-profile-popover-user"><strong>{session.user.name}</strong><small>{session.user.roleName||'Employee'}</small></div><Link href="/profile" role="menuitem" onClick={()=>setProfileMenuOpen(false)}><UserCircle size={17}/>View Profile</Link><button type="button" role="menuitem" onClick={()=>{setProfileMenuOpen(false);setLogoutConfirm(true)}}><LogOut size={17}/>Log out</button></div>}</div></div>
   </header>
   <EmployeeFieldTracker/><main className="employee-app-main"><WorkspaceNotices/><div key={page} className="employee-page-stage"><LoadingBoundary>{isAllowed?content:<Empty title="Access restricted" description="This section is not available for your Employee account."/>}</LoadingBoundary></div></main>
   <NavigationDock items={flat} keys={['dashboard','attendance','leave']} page={page} icons={icons} menuOpen={mobile} onMenu={()=>setMobile(v=>!v)} onNavigate={()=>setMobile(false)} onQuick={()=>{setMobile(false);setQuickOpen(true)}}/>{quickMenu}{notificationPopup}
   {mobile&&<><button className="employee-more-scrim" aria-label="Close menu" onClick={()=>setMobile(false)}/><section className="employee-more-sheet"><div className="employee-more-handle"/><div className="employee-more-links">{moreItems.map(([key,label])=>{const Icon=icons[key]??LayoutDashboard;return <Link href={'/'+key} key={key} aria-current={page===key?'page':undefined} onClick={()=>setMobile(false)}><Icon size={19}/><span>{label}</span><ChevronRight size={16}/></Link>})}<Link href="/profile" aria-current={page==='profile'?'page':undefined} onClick={()=>setMobile(false)}><UserCircle size={19}/><span>My profile</span><ChevronRight size={16}/></Link><Link href="/security" aria-current={page==='security'?'page':undefined} onClick={()=>setMobile(false)}><LockKeyhole size={19}/><span>My security</span><ChevronRight size={16}/></Link><button type="button" onClick={()=>{setMobile(false);toggleNotificationPopover()}}><Bell size={19}/><span>Notifications</span>{unreadNotices>0&&<span className="nav-notification-count">{unreadBadge}</span>}<ChevronRight size={16}/></button></div></section></>}
   {logoutConfirm&&<LogoutDialog onClose={closeLogout} onLogout={logout}/>}
  </div>;
 }

 const settingsPage=can(session.user.scope==='PLATFORM'?'system':'company')?'settings':'security';
 return <div className={'app-shell workspace-unified-shell navigation-design '+(session.user.scope==='PLATFORM'?'platform-shell':'tenant-shell')+(concept?' dashboard-concept-shell':'')} data-nav-collapsed={navAppearance.collapsed} data-nav-hovered={navAppearance.hovered} style={{'--primary':concept?'#245cf4':primaryColor} as React.CSSProperties}>
 {mobile&&<button className="mobile-scrim" aria-label="Close navigation" onClick={()=>setMobile(false)}/>}
 <aside id="workspace-sidebar" className={'sidebar '+(mobile?'open':'')} onPointerEnter={e=>{if(e.pointerType==='mouse')navAppearance.setHovered(true)}} onPointerLeave={e=>{if(e.pointerType==='mouse')navAppearance.setHovered(false)}}>
 
 {concept?<Link className="brand concept-brand" href="/dashboard" onClick={()=>setMobile(false)}><span className="concept-brand-mark"><LogoImage src={companyLogo} alt={(workspaceBrand.name??'Company')+' logo'} onError={e=>{if(!e.currentTarget.src.endsWith(TCW_PRODUCT_LOGO))e.currentTarget.src=TCW_PRODUCT_LOGO}}/></span><span><strong>TCW HR</strong><small>{workspaceBrand.name??session.company?.name??'Company'} workspace</small></span></Link>:<Link className="brand" href="/dashboard" onClick={()=>setMobile(false)}><span className="brand-mark brand-logo tcw-default-logo">{session.user.scope==='TENANT'?<LogoImage src={companyLogo} alt={(workspaceBrand.name??'Company')+' logo'} onError={e=>{e.currentTarget.src=TCW_PRODUCT_LOGO}}/>:<BrandLogo/>}</span><span><strong>{session.user.scope==='TENANT'?(workspaceBrand.name??session.company?.name??'TCW HR Software'):<><span>TCW HR</span> <span>Software</span></>}</strong><small>{session.user.scope==='PLATFORM'?'SUPER ADMIN':'HR MANAGEMENT'}</small></span></Link>}
  <nav ref={navRef} aria-label="Main navigation">{(concept?conceptNav:nav).map(g=>({...g,items:g.items.filter(([key])=>!['settings','security'].includes(key))})).filter(g=>g.items.length).map(g=><div className="nav-group" key={g.group}><span className="nav-group-label">{g.group}</span>{g.items.map(([key,label])=>{const Icon=icons[key]??LayoutDashboard;return <Link href={'/'+key} key={key} className={'nav-item '+(page===key?'selected':'')} aria-current={page===key?'page':undefined} title={label} aria-label={label} onClick={()=>setMobile(false)}><Icon size={19} strokeWidth={1.8}/><span>{label}</span>{key==='notifications'&&unreadNotices>0&&<span className="nav-notification-count">{unreadBadge}</span>}</Link>})}</div>)}{concept&&<div className="concept-more"><button className={'nav-item '+(moreNav?'expanded':'')} aria-label="More modules" aria-expanded={moreNav} onClick={()=>setMoreNav(v=>!v)}><Ellipsis size={20} aria-hidden="true"/><span>More</span><ChevronDown className="concept-more-chevron" size={14} aria-hidden="true"/></button>{moreNav&&<div className="concept-extra-nav">{extraNav.map(g=><div className="nav-group" key={g.group}><span className="nav-group-label">{g.group}</span>{g.items.map(([key,label])=>{const Icon=icons[key]??LayoutDashboard;return <Link href={'/'+key} key={key} className={'nav-item '+(page===key?'selected':'')} aria-current={page===key?'page':undefined} title={label} aria-label={label} onClick={e=>{if(key==='notifications'){e.preventDefault();toggleNotificationPopover()}setMobile(false)}}><Icon size={18}/><span>{label}</span>{key==='notifications'&&unreadNotices>0&&<span className="nav-notification-count">{unreadBadge}</span>}</Link>})}</div>)}</div>}</div>}</nav>
 <div className="sidebar-bottom"><Link href="/profile" className="concept-settings-link" aria-label="My profile" title="My profile" aria-current={page==='profile'?'page':undefined} onClick={()=>setMobile(false)}><UserCircle size={19}/><span>My profile</span></Link><Link href="/security" className="concept-settings-link" aria-label="My security" title="My security" aria-current={page==='security'?'page':undefined} onClick={()=>setMobile(false)}><LockKeyhole size={19}/><span>My security</span></Link><Link href={'/'+settingsPage} className="concept-settings-link" aria-label="Settings" title="Settings" aria-current={page===settingsPage?'page':undefined} onClick={()=>setMobile(false)}><Settings size={19}/><span>Settings</span></Link></div>
 </aside>
 <div className="main-shell"><header className="topbar"><div className="header-left">{concept&&<Link href="/dashboard" className="concept-mobile-brand"><span><LogoImage src={companyLogo} alt="Company logo" onError={e=>{if(!e.currentTarget.src.endsWith(TCW_PRODUCT_LOGO))e.currentTarget.src=TCW_PRODUCT_LOGO}}/></span>TCW HR</Link>}<button className="icon-button mobile-toggle" aria-label={mobile?'Close navigation':'Open navigation'} aria-expanded={mobile} onClick={()=>setMobile(v=>!v)}><PanelLeft size={21}/></button><span className="breadcrumb">Workspace <span>/</span><strong>{page==='settings'?'Settings':current?.[1]??'Notifications'}</strong></span></div><PlanExpiryNotice/><div className="header-right">{session.user.scope==='TENANT'&&<div className="notification-control" onPointerEnter={e=>{if(e.pointerType==='mouse')openNotificationPopover()}} onPointerLeave={e=>{if(e.pointerType==='mouse')setNoticeOpen(false)}}><button type="button" className="notification-button icon-button" aria-label={unreadNotices>0?'Notifications, '+unreadBadge+' unread':'Notifications'} aria-expanded={noticeOpen} onClick={toggleNotificationPopover}><Bell size={20}/>{unreadNotices>0&&<i className="notification-count-badge">{unreadBadge}</i>}</button>{notificationMenu}</div>}<span className="header-divider"/><div className="employee-profile-menu" onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setProfileMenuOpen(false)}}><button type="button" ref={profileMenuTrigger} className="header-avatar employee-admin-avatar" aria-label="Open profile menu" aria-haspopup="menu" aria-expanded={profileMenuOpen} onClick={()=>setProfileMenuOpen(v=>!v)}><Avatar name={session.user.name} src={session.user.avatar}/><ChevronDown size={14}/></button>{profileMenuOpen&&<div className="employee-profile-popover" role="menu"><div className="employee-profile-popover-user"><strong>{session.user.name}</strong><small>{session.user.roleName||readable(session.user.role)}</small></div><Link href="/profile" role="menuitem" onClick={()=>setProfileMenuOpen(false)}><UserCircle size={17}/>View Profile</Link><button type="button" role="menuitem" onClick={()=>{setProfileMenuOpen(false);setLogoutConfirm(true)}}><LogOut size={17}/>Log out</button></div>}</div></div></header>{session.proxy&&<div className="company-proxy-banner" role="status"><ShieldCheck size={18}/><div><strong>Super Admin proxy · {session.company?.name}</strong><small>Actions are recorded as {session.proxy.actorName}. Ends at {new Date(session.proxy.expiresAt).toLocaleTimeString()}.</small></div><button type="button" className="btn secondary small" onClick={async()=>{try{await api("auth/logout","POST",{},session.csrf)}finally{clearLocalSessionState();window.location.assign(session.proxy!.returnUrl)}}}>End proxy / Super Admin</button></div>}<main className="workspace-main"><WorkspaceNotices/><div key={page} className="page-stage"><LoadingBoundary>{isAllowed?content:<Empty title="Access restricted" description="Your role does not have access to this workspace."/>}</LoadingBoundary></div><footer className="app-footer"><span>© TCW HR Software</span><span>{session.user.scope==='PLATFORM'?'Platform administration':session.user.role==='EMPLOYEE'?'Employee self service':'HR & workforce management'}</span></footer></main></div>
 <NavigationDock items={flat} keys={session.user.scope==='PLATFORM'?['dashboard','companies','invoices']:['dashboard','employees','attendance']} page={page} icons={icons} menuOpen={mobile} onMenu={()=>setMobile(v=>!v)} onNavigate={()=>setMobile(false)} onQuick={()=>{setMobile(false);setQuickOpen(true)}}/>{quickMenu}{notificationPopup}
 {logoutConfirm&&<LogoutDialog onClose={closeLogout} onLogout={logout}/>}

 </div>;
}

async function checkSignupAvailability(){
 const result=await api('auth/signup-verification');
 if(typeof result?.required!=='boolean')throw new Error('The registration service is starting or temporarily unavailable. Please try again.');
 return result.required;
}

export function Login({scope,mode='login',resetToken='',prefillCompanyCode='',prefillUser=''}:{scope:'TENANT'|'PLATFORM';mode?:string;resetToken?:string;prefillCompanyCode?:string;prefillUser?:string}){
 const productLogo=useProductLogo();
 useEffect(trackNativeValidation,[]);
 const returnParams=useSearchParams();const returnPath=workspaceReturnPath(returnParams.get('next'),scope);
 const router=useRouter();
 const[twoFactorRequired,setTwoFactorRequired]=useState(false),[twoFactorCode,setTwoFactorCode]=useState('');
 const[companyCode,setCompanyCode]=useState(prefillCompanyCode),[companyCodeSaved,setCompanyCodeSaved]=useState(false),[email,setEmail]=useState(prefillUser),[password,setPassword]=useState(''),[confirmPassword,setConfirmPassword]=useState(''),[remember,setRemember]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[resetReady,setResetReady]=useState(mode!=='reset-password'),[resetChecking,setResetChecking]=useState(mode==='reset-password');
 const[companyName,setCompanyName]=useState(''),[ownerName,setOwnerName]=useState(''),[phone,setPhone]=useState(''),[plan,setPlan]=useState('STARTER'),[terms,setTerms]=useState(false),[contactConsent,setContactConsent]=useState(false),[created,setCreated]=useState<Row|null>(null),[employeeApp,setEmployeeApp]=useState(false),[loginBrand,setLoginBrand]=useState<Row|null>(null);
 const signup=scope==='TENANT'&&mode==='signup';
 const[otpRequired,setOtpRequired]=useState<boolean|null>(null);
 const[signupChecking,setSignupChecking]=useState(true);
 const[signupCheckAttempt,setSignupCheckAttempt]=useState(0);
 const[signupChallenge,setSignupChallenge]=useState<{id:string;resendAt:number}|null>(null);
 const[signupOtpOpen,setSignupOtpOpen]=useState(false),[signupSending,setSignupSending]=useState(false),[signupOtpError,setSignupOtpError]=useState('');
 const[signupEmailCode,setSignupEmailCode]=useState(''),[signupWhatsAppCode,setSignupWhatsAppCode]=useState('');
 const[resendSeconds,setResendSeconds]=useState(0);
 const[recoveryErrors,setRecoveryErrors]=useState<{companyCode?:string;email?:string}>({});
 useEffect(()=>{
  if(!signup)return;
  let active=true;
  setSignupChecking(true);
  checkSignupAvailability().then(required=>{if(active)setOtpRequired(required)}).catch(error=>{
   if(active){setOtpRequired(null);setError(error.message);}
  }).finally(()=>{if(active)setSignupChecking(false)});
  return()=>{active=false};
 },[signup,signupCheckAttempt]);
 useEffect(()=>{
  if(!signupChallenge)return;
  const update=()=>setResendSeconds(Math.max(0,Math.ceil((signupChallenge.resendAt-Date.now())/1000)));
  update();
  const ticker=window.setInterval(update,1000);
  return()=>window.clearInterval(ticker);
 },[signupChallenge]);
 function resetSignupCodes(){
  setSignupChallenge(null);setSignupOtpOpen(false);setSignupOtpError('');setSignupEmailCode('');setSignupWhatsAppCode('');setError('');
 }
 async function requestSignupCodes(){
  setSignupOtpOpen(true);setSignupSending(true);setSignupOtpError('');
  try{
   const result=await api('auth/signup-verification','POST',{ownerEmail:email.trim(),phone:phone.trim(),allowWhatsAppCode:true});
   setSignupEmailCode('');setSignupWhatsAppCode('');
   setResendSeconds(result.resendAfterSeconds);
   setSignupChallenge({id:result.id,resendAt:Date.now()+result.resendAfterSeconds*1000});
  }catch(failure){
   setSignupOtpError(failure instanceof Error?failure.message:'Unable to send verification codes.');
  }finally{setSignupSending(false)}
 }

 async function createSignup(verification?:{id:string;emailCode:string;whatsappCode:string}){
  const r=await api('auth/signup','POST',{
   companyName,ownerName,ownerEmail:email.trim(),phone:phone.trim(),plan,acceptTerms:true,contactConsent:true,
   ...(verification?{verification}:{}),
  });
  resetSignupCodes();setCreated(r);setMessage('Your company workspace is ready.');
 }

 async function verifySignup(event:React.FormEvent){
  event.preventDefault();
  if(busy||!signupChallenge)return;
  if(signupEmailCode.length!==6||signupWhatsAppCode.length!==6){
   setSignupOtpError('Enter both six-digit verification codes.');
   const inputs=event.currentTarget.querySelectorAll<HTMLInputElement>('.otp-code-control input');
   const first=inputs[signupEmailCode.length!==6?0:1];
   first?.focus({preventScroll:true});first?.scrollIntoView({block:'nearest',inline:'nearest'});
   return;
  }
  setBusy(true);setSignupOtpError('');
  try{await createSignup({id:signupChallenge.id,emailCode:signupEmailCode,whatsappCode:signupWhatsAppCode});}
  catch(failure){setSignupOtpError(failure instanceof Error?failure.message:'Unable to verify the codes.');}
  finally{setBusy(false);}
 }

 async function resendSignup(){
  if(busy||resendSeconds>0)return;
  setBusy(true);
  try{await requestSignupCodes()}finally{setBusy(false)}
 }

 const loginBrandLogo=String(loginBrand?.logo||productLogo),loginBrandName=String(loginBrand?.name??(employeeApp?'TCW Employee':'TCW HR Software')),loginBrandColor=String(loginBrand?.primaryColor??'#0369a1');
 useEffect(()=>{setEmployeeApp(scope==='TENANT'&&isEmployeeNativeApp())},[scope]);
 useEffect(()=>{if(scope!=='TENANT'||signup||mode==='reset-password'){setLoginBrand(null);return;}const code=companyCode.trim().toUpperCase();if(code.length<3){setLoginBrand(null);return;}let active=true;const timer=window.setTimeout(()=>{api('tenant-branding/'+encodeURIComponent(code)).then(r=>{if(active)setLoginBrand(r?.found?r:null)}).catch(()=>{if(active)setLoginBrand(null)})},280);return()=>{active=false;window.clearTimeout(timer)}},[scope,signup,mode,companyCode]);
 useEffect(()=>{if(scope==='TENANT'&&mode==='signup'&&isEmployeeNativeApp())router.replace('/login')},[scope,mode,router]);
 useEffect(()=>{if(scope!=='TENANT'||mode!=='login')return;const incoming=prefillCompanyCode.trim().toUpperCase();try{const saved=window.localStorage.getItem(companyCodeStorageKey())??'';const code=incoming||saved;if(code){setCompanyCode(code);setCompanyCodeSaved(true);if(incoming)window.localStorage.setItem(companyCodeStorageKey(),code)}}catch{}},[scope,mode,prefillCompanyCode]);
 useEffect(()=>{if(mode!=='login')return;let active=true;const key=`tcw_remember_${scope.toLowerCase()}`,activeKey=`tcw_active_window_${scope.toLowerCase()}`;let shouldResume=false;try{const saved=JSON.parse(window.localStorage.getItem(key)??'null');const windowActive=window.sessionStorage.getItem(activeKey)==='1';shouldResume=!!saved||windowActive;if(saved){setRemember(true);if(saved.email)setEmail(String(saved.email));}}catch{}
 if(!shouldResume)return()=>{active=false};
 (async()=>{try{const current=await api('auth/me');if(active&&current?.user?.scope===scope){
   if(scope==='TENANT'&&isHrPortalHost()&&current.user?.role==='EMPLOYEE'){const code=String(current.company?.code??''),user=String(current.user?.loginId??current.user?.email??'');try{await api('auth/logout','POST',{},current.csrf)}catch{}clearLocalSessionState();window.location.replace(portalLoginUrl('EMPLOYEE',code,user));return;}
   if(scope==='TENANT'&&isEmployeePortalHost()&&current.user?.role!=='EMPLOYEE'){const code=String(current.company?.code??''),user=String(current.user?.loginId??current.user?.email??'');try{await api('auth/logout','POST',{},current.csrf)}catch{}clearLocalSessionState();window.location.replace(portalLoginUrl('HR',code,user));return;}
   if(isEmployeeNativeApp()&&current.user?.role!=='EMPLOYEE'){try{await api('auth/logout','POST',{},current.csrf)}catch{}clearLocalSessionState();setError('This is the TCW Employee app. Sign in with an Employee account.');return;}
   try{window.localStorage.setItem('tcw_portal_scope',scope);window.sessionStorage.setItem(activeKey,'1')}catch{}router.replace(returnPath)}}catch{}})();return()=>{active=false}},[mode,scope,router,returnPath]);
 useEffect(()=>{if(mode!=='reset-password')return;let active=true;(async()=>{try{if(!resetToken)throw new Error('This reset link is invalid or expired.');await api('auth/reset-password/claim','POST',{token:resetToken});if(active){setResetReady(true);setResetChecking(false)}}catch(e:any){if(active){setResetReady(false);setResetChecking(false);setError(e?.message??'This reset link is invalid, expired, or already used.')}}})();return()=>{active=false}},[mode,resetToken]);
 async function submit(e:React.FormEvent){e.preventDefault();if(busy)return;const form=e.currentTarget instanceof HTMLFormElement?e.currentTarget:null;setBusy(true);setError('');setRecoveryErrors({});try{
  if(signup){
   const invalid:Record<string,string>={};
   if(companyName.trim().length<2)invalid.companyName='Enter your company name.';
   if(ownerName.trim().length<2)invalid.ownerName='Enter the HR administrator’s name.';
   if(email.trim().length>200||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email.trim())||email.trim().split('@').length!==2)invalid.ownerEmail='Enter a valid email address.';
   if(!/^\+[1-9]\d{7,14}$/.test(phone.trim().replace(/[ ()-]/g,'')))invalid.phone='Enter a valid mobile number for the selected country.';
   if(!terms)invalid.acceptTerms='Accept the Terms and Privacy notice to start a trial.';
   if(!contactConsent)invalid.contactConsent='Please allow us to contact you about your trial.';
   if(form&&Object.keys(invalid).length){showInlineFormErrors(form,invalid);return;}
   if(otpRequired===null)return;
   if(otpRequired){if(signupChallenge)setSignupOtpOpen(true);else await requestSignupCodes();return;}
   await createSignup();
  }
  else if(mode==='reset-password'){if(password!==confirmPassword){if(form)showInlineFormErrors(form,{confirmPassword:'Passwords do not match.'});return;}const r=await api('auth/reset-password','POST',{password});setMessage(r.message);setResetReady(false);setPassword('');setConfirmPassword('')}
  else if(mode==='forgot-password'){
   const errors:{companyCode?:string;email?:string}={};
   if(scope==='TENANT'&&(!/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/i.test(companyCode.trim())||companyCode.trim().length<3||companyCode.trim().length>60))errors.companyCode='Enter a valid company code, for example TCW-123456.';
   if(email.trim().length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))errors.email='Enter a valid email address.';
   if(Object.keys(errors).length){setRecoveryErrors(errors);if(form)focusFormError(form,{...(errors.companyCode?{companyCode:errors.companyCode}:{}),...(errors.email?{username:errors.email}:{})});return;}
   const r=await api('auth/forgot-password','POST',{scope,email:email.trim(),...(scope==='TENANT'?{companyCode:companyCode.trim()}: {})});
   setMessage(r.message);
  }
  else{const r=await api('auth/login','POST',{email:email.trim(),password,remember,...(twoFactorRequired?{twoFactorCode}:{}),...(scope==='TENANT'?{companyCode:companyCode.trim().toUpperCase()}: {})});if(r.twoFactorRequired){setTwoFactorRequired(true);return;}if(r.user.scope!==scope){await api('auth/logout','POST',{},r.csrf);throw new Error('Use the correct portal for this account.')}
   if(scope==='TENANT'&&isHrPortalHost()&&r.user.role==='EMPLOYEE'){await api('auth/logout','POST',{},r.csrf).catch(()=>{});clearLocalSessionState();window.location.replace(portalLoginUrl('EMPLOYEE',companyCode,email));return;}
   if(scope==='TENANT'&&isEmployeePortalHost()&&r.user.role!=='EMPLOYEE'){await api('auth/logout','POST',{},r.csrf).catch(()=>{});clearLocalSessionState();window.location.replace(portalLoginUrl('HR',companyCode,email));return;}
   if(isEmployeeNativeApp()&&r.user.role!=='EMPLOYEE'){await api('auth/logout','POST',{},r.csrf).catch(()=>{});clearLocalSessionState();throw new Error('This is the TCW Employee app. Sign in with your Employee account.')}try{window.localStorage.setItem('tcw_portal_scope',scope);window.sessionStorage.setItem(`tcw_active_window_${scope.toLowerCase()}`,'1');if(scope==='TENANT'){window.localStorage.setItem(companyCodeStorageKey(),companyCode.trim().toUpperCase());setCompanyCodeSaved(true)}const key=`tcw_remember_${scope.toLowerCase()}`;if(remember)window.localStorage.setItem(key,JSON.stringify({email:email.trim()}));else window.localStorage.removeItem(key)}catch{}if(returnPath==='/dashboard'&&r.sessionExpiresAt)prefetchDashboard(r);router.replace(returnPath)}
 }catch(e:any){
  const problem=String(e?.message??'Please try again.');
  if(mode!=='forgot-password'&&form){const fields=visibleFieldErrors(form,e);if(Object.keys(fields).length){showInlineFormErrors(form,fields);return;}}
  if(mode==='forgot-password'&&form){
   const errors=visibleFieldErrors(form,e);
   const companyError=errors.companyCode||(/^company ?code:/i.test(problem)?problem.slice(problem.indexOf(':')+1).trim():'');
   const emailError=(e as {fields?:Record<string,string>})?.fields?.email||(/^email:/i.test(problem)?problem.slice(problem.indexOf(':')+1).trim():'');
   if(companyError||emailError){
    setRecoveryErrors({companyCode:companyError,email:emailError});
    focusFormError(form,{...(companyError?{companyCode:companyError}:{}),...(emailError?{username:emailError}:{})});
   }else setError(problem);
  }else setError(problem);
 }finally{setBusy(false)}}

 const title=signup?'Create your company workspace':mode==='forgot-password'?'Forgot password':mode==='reset-password'?'Create password':'Sign in';
 const subtitle=mode==='forgot-password'?'Reset access to your TCW HR Software account.':mode==='reset-password'?'This one-time link expires after 10 minutes.':null;
 const loginPath=scope==='PLATFORM'?'/admin-login':'/login';
 const forgotPath=scope==='PLATFORM'?'/admin-forgot-password':'/forgot-password';
 async function installApp(){const prompt=(window as any).__tcwInstallPrompt;if(prompt){await prompt.prompt();const choice=await prompt.userChoice;if(choice?.outcome==='accepted')(window as any).__tcwInstallPrompt=undefined;return;}const ios=/iPad|iPhone|iPod/.test(navigator.userAgent);window.alert(ios?'On iPhone/iPad: open this page in Safari, tap Share, then Add to Home Screen. Apple requires this manual step.':employeeApp?'Open the browser menu and choose Install TCW Employee / Install app. Chrome or Edge works best on computers.':'Open the browser menu and choose Install TCW HR Software / Install app. Chrome or Edge works best on computers.');}
 return <div className={'auth-refresh auth-welcome '+(signup?'entry-signup ':'')+(scope==='PLATFORM'?'entry-platform':'entry-tenant')} style={{'--primary':scope==='TENANT'?loginBrandColor:'#0369a1'} as React.CSSProperties}>
   <aside className="entry-side">
    <Link className="entry-brand" href={loginPath}><span className="entry-logo">{scope==='TENANT'?<LogoImage src={loginBrandLogo} alt={loginBrandName+' logo'} onError={e=>{e.currentTarget.src=TCW_PRODUCT_LOGO}}/>:<BrandLogo/>}</span><span><strong>{scope==='PLATFORM'?'Tech Cyber Warrior':loginBrandName}</strong><small>{scope==='PLATFORM'?'TCW HR SOFTWARE · SUPER ADMIN':employeeApp?'EMPLOYEE SELF SERVICE':'HR & ADMIN PORTAL'}</small></span></Link>
    <div className="entry-copy"><span className="entry-kicker"><i/>{scope==='PLATFORM'?'PLATFORM ADMINISTRATION':employeeApp?'EMPLOYEE SELF SERVICE':'YOUR PEOPLE. YOUR WORKSPACE.'}</span>
     <h1>{signup?<>Welcome<br/><em>aboard.</em></>:mode==='forgot-password'?<>Let’s get<br/><em>you back.</em></>:mode==='reset-password'?<>A fresh<br/><em>start.</em></>:<>Welcome<br/><em>back.</em></>}</h1>
     <p>{signup?'Your people. Your workspace. A better way to work together.':mode==='forgot-password'?'We’ll help you get back to your workspace securely.':mode==='reset-password'?'A new password. The same connected workspace.':scope==='PLATFORM'?'Your platform, connected. Sign in to continue.':'Your workday, connected. Sign in to continue.'}</p>
     <div className="entry-preview" aria-hidden="true"><div className="entry-preview-header"><span><span className="entry-preview-mark"><LayoutDashboard size={17}/></span>Your workspace</span><small>PRODUCT PREVIEW</small></div><div className="entry-preview-title">Everything in one place<span>Built around your workday</span></div><div className="entry-preview-modules">{(scope==='PLATFORM'?[[Building2,'Companies'],[CreditCard,'Billing'],[Headphones,'Support']]:[[Users,'People'],[Clock3,'Attendance'],[Wallet,'Payroll']]).map(([Icon,label]:any)=><div key={label}><Icon size={21}/><span>{label}</span></div>)}</div><div className="entry-preview-row"><span className="entry-preview-avatar">TC</span><div><strong>A connected team</strong><small>One organized workspace</small></div><CheckCircle2 size={21}/></div></div>
     <div className="entry-benefits"><span><CheckCircle2 size={16}/>Clear daily workflows</span><span><ShieldCheck size={16}/>Access by role</span><span><Monitor size={16}/>Desktop & mobile</span></div>
    </div>
    <div className="entry-side-foot"><span>{scope==='PLATFORM'?'Secure platform administration':employeeApp?'Secure employee workspace':'Secure workspace'}</span><span>{scope==='PLATFORM'?'Tech Cyber Warrior':employeeApp?'TCW Employee':'TCW HR Software'}</span></div>
   </aside>
   <main className="entry-main"><div className="entry-card">
    <div className="entry-mobile-brand"><span className="entry-logo">{scope==='TENANT'?<LogoImage src={loginBrandLogo} alt={loginBrandName+' logo'} onError={e=>{e.currentTarget.src=TCW_PRODUCT_LOGO}}/>:<BrandLogo alt="TCW HR Software"/>}</span><span><strong>{scope==='PLATFORM'?'TCW HR Software':loginBrandName}</strong><small>{scope==='PLATFORM'?'SUPER ADMIN':employeeApp?'EMPLOYEE SELF SERVICE':'HR & ADMIN PORTAL'}</small></span></div>
    <div className="entry-head"><span className="entry-badge">{scope==='PLATFORM'?'SECURE LOGIN':signup?'HR ADMIN SIGNUP':employeeApp?'EMPLOYEE APP':'COMPANY PORTAL'}</span><span className="entry-secure"><LockKeyhole size={14}/> Secure access</span></div>
    <h2>{title}</h2>{subtitle&&<p className="entry-subtitle">{subtitle}</p>}{scope==='TENANT'&&employeeApp&&mode==='login'&&returnParams.get('install')==='1'&&<button type="button" className="btn secondary entry-install-cta" onClick={installApp}>Install TCW Employee app</button>}
    {resetChecking?<section className="reset-success-panel"><span className="auth-spinner"/><h3>Checking reset link</h3></section>:mode==='reset-password'&&!resetReady&&!message?<section className="reset-success-panel"><span className="reset-success-icon"><LockKeyhole size={24}/></span><h3>Link unavailable</h3><p>{error||'This reset link is invalid, expired, or has already been used.'}</p><Link className="btn primary" href={forgotPath}>Request a new link <ArrowRight size={16}/></Link></section>:message?(created?<section className="trial-success-panel"><div className="trial-success-head"><span className="trial-success-icon"><ShieldCheck size={22}/></span><div><small>TRIAL WORKSPACE READY</small><h3>Check your email for login details</h3><p>Your Company Code, User ID and temporary password were sent to <strong>{email}</strong>.</p></div></div><div className="signup-email-delivery"><ShieldCheck size={18}/><div><strong>Credentials sent securely by email</strong><small>Check Inbox and Spam/Junk. Use the temporary password once, then create your private password.</small></div></div><div className="signup-created-actions"><button className="btn primary" type="button" onClick={()=>router.push('/login')}>Continue to sign in <ArrowRight size={16}/></button></div></section>:mode==='forgot-password'?<section className="reset-success-panel recovery-request-panel" role="status" aria-labelledby="recovery-request-title"><span className="reset-success-icon"><LockKeyhole size={24}/></span><h3 id="recovery-request-title">Check your recovery details</h3><p>{message}</p><p>If no link arrives, check your {scope==='TENANT'?'Company Code and registered email':'registered administrator email'}, or look in Spam.</p><div className="recovery-actions"><button className="btn secondary" type="button" onClick={()=>setMessage('')}>Edit details</button><Link className="btn primary" href={loginPath}>Back to sign in <ArrowRight size={16}/></Link></div></section>:mode==='reset-password'?<section className="reset-success-panel"><span className="reset-success-icon"><ShieldCheck size={24}/></span><h3>Password created</h3><p>Your reset link has been consumed and cannot be used again. Sign in with your new password.</p><Link className="btn primary" href={loginPath}>Go to sign in <ArrowRight size={16}/></Link></section>:<div className="notice success-notice">{message}{!signup&&<Link href={loginPath}>Back to sign in</Link>}</div>):
    <form onSubmit={submit} noValidate={signup||mode==='forgot-password'} className="entry-form" aria-label={signup?'Company signup':mode==='login'?'Account sign in':'Account recovery'}>{signup?<><div className="entry-section-heading"><Building2 size={17}/><span>Company & administrator</span></div><div className="entry-signup-grid"><label>Company name<input name="companyName" required value={companyName} onChange={e=>setCompanyName(e.target.value)} autoComplete="organization" placeholder="Your company name"/></label><label>HR admin name<input name="ownerName" required value={ownerName} onChange={e=>setOwnerName(e.target.value)} autoComplete="name" placeholder="HR admin full name"/></label><label>Email address<input name="ownerEmail" type="email" required value={email} onChange={e=>{setEmail(e.target.value);resetSignupCodes()}} autoComplete="email" placeholder="name@example.com"/></label><label>Mobile number<input name="phone" required minLength={7} maxLength={30} value={phone} onChange={e=>{setPhone(e.target.value);resetSignupCodes()}} autoComplete="tel" inputMode="tel" placeholder="+91 9876543210"/></label></div><div className="entry-section-heading"><Layers size={17}/><span>Your trial workspace</span><small>3 days</small></div><label>Trial plan<select aria-label="Trial plan" value={plan} onChange={e=>setPlan(e.target.value)}><option value="STARTER">Starter</option><option value="GROWTH">Growth</option><option value="ENTERPRISE">Enterprise</option></select></label><label className="entry-terms-check"><input name="acceptTerms" type="checkbox" checked={terms} onChange={e=>setTerms(e.target.checked)}/><span>I agree to the <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy notice</Link>.</span></label><label className="entry-terms-check"><input name="contactConsent" type="checkbox" checked={contactConsent} onChange={e=>setContactConsent(e.target.checked)}/><span>I agree that TCW HR Software may contact me by phone or email about this trial.</span></label>{error&&<div className="verification-error" role="alert">{error}</div>}{otpRequired===null?<button type="button" className="btn primary entry-submit" disabled={signupChecking} onClick={()=>{setError('');setSignupCheckAttempt(attempt=>attempt+1)}}>{signupChecking?'Connecting to registration…':'Try connecting again'}<ArrowRight size={17}/></button>:<button className="btn primary entry-submit" disabled={busy}>{busy?'Please wait…':'Create trial workspace'}<ArrowRight size={17}/></button>}</>:<>{scope==='TENANT'&&mode!=='reset-password'&&(!companyCodeSaved||mode==='forgot-password')&&<label>{employeeApp?'Company Code':'Company Code'}<span className="entry-field-control"><Building2 size={18}/><input name="companyCode" required minLength={mode==='forgot-password'?3:undefined} maxLength={60} pattern={mode==='forgot-password'?'[A-Z0-9\\-]+':undefined} value={companyCode} onChange={e=>{setCompanyCode(e.target.value.toUpperCase());setRecoveryErrors(previous=>({...previous,companyCode:undefined}))}} aria-invalid={!!recoveryErrors.companyCode} aria-describedby={recoveryErrors.companyCode?'recovery-company-error':undefined} autoComplete="organization" placeholder="Example: TCW-123456"/></span>{recoveryErrors.companyCode&&<small id="recovery-company-error" className="recovery-field-error" role="alert">{recoveryErrors.companyCode}</small>}</label>}{mode!=='reset-password'&&<label>{mode==='forgot-password'?(employeeApp?'Registered employee email':'Email address'):(employeeApp?'User ID / Employee ID / Phone':'User ID, email or phone')}<span className="entry-field-control"><UserRound size={18}/><input type={mode==='forgot-password'?'email':'text'} name="username" required maxLength={mode==='forgot-password'?254:undefined} autoComplete="username" value={email} onChange={e=>{setEmail(e.target.value);setRecoveryErrors(previous=>({...previous,email:undefined}))}} aria-invalid={!!recoveryErrors.email} aria-describedby={recoveryErrors.email?'recovery-email-error':undefined} placeholder={mode==='forgot-password'?'name@example.com':scope==='PLATFORM'?'TCW-ADMIN':employeeApp?'TCW1234':'TCW2104'}/></span>{recoveryErrors.email&&<small id="recovery-email-error" className="recovery-field-error" role="alert">{recoveryErrors.email}</small>}</label>}{mode!=='forgot-password'&&<label>{mode==='reset-password'?'Create password':'Password'}<PasswordField entry name="password" required minLength={mode==='reset-password'?8:undefined} maxLength={128} autoComplete={mode==='login'?'current-password':'new-password'} value={password} onChange={e=>setPassword(e.target.value)} placeholder="Enter your password"/></label>}{mode==='reset-password'&&<label>Confirm password<PasswordField name="confirmPassword" required minLength={8} maxLength={128} autoComplete="new-password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} placeholder="Re-enter your new password"/></label>}{mode==='login'&&<div className="entry-options"><label className="entry-remember"><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/><span>Remember me</span></label><Link className="entry-forgot-link" href={forgotPath}>Forgot password?</Link></div>}{error&&!twoFactorRequired&&<div className="entry-error" role="alert">{error}</div>}<button className="btn primary entry-submit" disabled={busy} aria-busy={mode==='login'&&busy||undefined}>{busy?(mode==='login'?'Signing in…':mode==='forgot-password'?'Sending reset link…':'Creating password…'):mode==='login'?'Sign in':mode==='forgot-password'?'Send reset link':'Create password'}{mode==='login'&&busy?<span className="entry-sign-in-spinner" aria-hidden="true"/>:<ArrowRight size={17} aria-hidden="true"/>}</button>{mode!=='login'&&<Link className="back-login" href={loginPath}>Back to sign in</Link>}</>}</form>}
    {signup&&signupOtpOpen&&<OtpDialog title="OTP verification" onClose={()=>{if(!busy)setSignupOtpOpen(false)}}>
     <form className="otp-dialog-form" onSubmit={verifySignup} noValidate>
      {signupSending?<OtpDeliveryStatus channels="Email and WhatsApp"/>:<>{signupChallenge&&<>
      <OtpCode label="Email code" description={'Sent to '+maskedOtpContact(email)} value={signupEmailCode} onChange={setSignupEmailCode} invalid={/email/i.test(signupOtpError)||(/both/i.test(signupOtpError)&&signupEmailCode.length!==6)} autoFocus/>
      <OtpCode label="WhatsApp code" description={'Sent to '+maskedOtpContact(phone)} value={signupWhatsAppCode} onChange={setSignupWhatsAppCode} invalid={/whatsapp/i.test(signupOtpError)||(/both/i.test(signupOtpError)&&signupWhatsAppCode.length!==6)} autoComplete="off"/>
      <button className="otp-confirm" disabled={busy}>{busy?'Verifying…':'Verify and create workspace'}</button></>}
      {signupOtpError&&<p className="verification-error" role="alert">{signupOtpError}</p>}
      <button type="button" className="otp-resend" disabled={busy||resendSeconds>0} onClick={()=>void resendSignup()}>{resendSeconds>0?`Resend OTP in ${resendSeconds}s`:signupChallenge?'Resend OTP':'Try again'}</button></>}
     </form>
    </OtpDialog>}
    {mode==='login'&&twoFactorRequired&&<OtpDialog title="Verify sign-in" onClose={()=>{
     if(!busy){setTwoFactorRequired(false);setTwoFactorCode('');setError('');}
    }}>
     <form className="otp-dialog-form" onSubmit={submit}>
      <label className="otp-password">Authenticator or recovery code
       <input name="twoFactorCode" required autoFocus autoComplete="one-time-code" autoCapitalize="off" spellCheck={false}
        value={twoFactorCode} onChange={event=>{setTwoFactorCode(event.target.value);setError('')}}/>
      </label>
      {error&&<p className="verification-error" role="alert">{error}</p>}
      <button className="otp-confirm" disabled={busy||!twoFactorCode.trim()}>{busy?'Verifying…':'Verify and sign in'}</button>
     </form>
    </OtpDialog>}
    {scope==='TENANT'&&mode==='login'&&!employeeApp&&<div className="entry-signup-link"><span>New company?</span><Link href="/signup">Start a 3-day trial <ArrowRight size={14}/></Link></div>}
    {signup&&<div className="entry-signup-link"><span>Already have a workspace?</span><Link href={loginPath}>Sign in <ArrowRight size={14}/></Link></div>}
    <nav className="entry-legal" aria-label="Account and legal links"><div className="entry-legal-row"><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link>{scope==='TENANT'&&<button type="button" className="entry-install-link" onClick={installApp}>Install app</button>}<a className="entry-company-link" href="https://techcyberwarrior.in" target="_blank" rel="noreferrer">Tech Cyber Warrior</a></div></nav>
   </div></main>
 </div>;
}
