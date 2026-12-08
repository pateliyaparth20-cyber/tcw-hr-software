'use client';
import React,{useEffect,useState} from 'react';
import {CircleAlert,Sparkles} from 'lucide-react';
import Link from 'next/link';
import {useApp,type Session} from './core';
import {billingLimited} from '../billing-access';
import {readable} from './config';
import './workspace-notices.css';

const day=86_400_000;

export function PlanExpiryNotice({company}:{company?:Session['company']}={}){
 const {session,can}=useApp();
 const planCompany=company??session.company;
 const {status,plan,expiresAt}=planCompany??{};
 const expiry=Date.parse(String(expiresAt??''));
 const showForHR=session.user.scope==='TENANT'&&session.user.role!=='EMPLOYEE'&&!session.proxy;
 const eligible=showForHR&&!!plan&&(status==='TRIAL'||status==='ACTIVE')&&Number.isFinite(expiry);
 const [now,setNow]=useState(()=>Date.now());

 useEffect(()=>{
  if(!eligible)return;
  let timer:ReturnType<typeof setTimeout>;
  function update(){
   clearTimeout(timer);
   const current=Date.now();
   setNow(current);
   const remaining=expiry-current;
   if(remaining<=0)return;
   const boundary=remaining>3*day?remaining-3*day:remaining-(Math.ceil(remaining/day)-1)*day;
   timer=setTimeout(update,Math.min(boundary,2_147_483_647));
  }
  update();
  document.addEventListener('visibilitychange',update);
  return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',update)};
 },[eligible,expiry]);

 const remaining=expiry-now;
 if(showForHR&&(billingLimited(planCompany,new Date(now))||eligible&&remaining<=0))return <aside className="plan-expiry-notice plan-expiry-ended" aria-label="Subscription expiry">
  <div className="plan-expiry-ended-track" role="status">
   <div className="plan-expiry-ended-message">
    <CircleAlert size={16} aria-hidden="true"/>
    <strong>Your plan has ended</strong>
    <span>Employee profiles and attendance remain available. Renew to process payroll, export reports or add employees.</span>
   </div>
  </div>
  {can('company','VIEW')&&<Link href="/subscription">View renewal options</Link>}
 </aside>;
 if(!eligible||remaining<=0||remaining>3*day)return null;

 const days=Math.ceil(remaining/day);
 const timeLeft=days===1?'within 24 hours':`in ${days} days`;
 const message=`${readable(String(plan).toLowerCase())} ${status==='TRIAL'?'trial':'plan'} expires ${timeLeft}`;
 return <aside className="plan-expiry-notice" aria-label="Subscription expiry">
  <div className="plan-expiry-track" role="status">
   <span key={message}>{message}</span>
  </div>
 </aside>;
}

export function WorkspaceNotices(){
 const {session}=useApp();
 const {id:userId,name,createdAt,scope}=session.user;
 const {id:companyId,name:companyName}=session.company??{};
 const proxy=Boolean(session.proxy);
 const [message,setMessage]=useState('');

 useEffect(()=>{
  if(scope!=='TENANT'||proxy||!companyId)return;
  const now=Date.now(),age=now-Date.parse(String(createdAt??''));
  if(!(age>=0&&age<=30*day))return;
  const key='tcw:first-login-welcome:'+userId;
  try{if(localStorage.getItem(key))return}catch{}
  setMessage(`Welcome to ${companyName||'your workspace'}, ${name.split(' ')[0]}!`);
  const timer=setTimeout(()=>{
   try{localStorage.setItem(key,String(now))}catch{}
   setMessage('');
  },3000);
  return()=>{clearTimeout(timer);setMessage('')};
 },[userId,name,createdAt,scope,companyId,companyName,proxy]);

 if(!message)return null;
 return <aside className="workspace-timed-notice" role="status">
  <Sparkles size={18} aria-hidden="true"/>
  <span>{message}</span>
 </aside>;
}
