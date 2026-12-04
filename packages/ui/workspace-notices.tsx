'use client';
import React,{useEffect,useState} from 'react';
import {Clock3,Sparkles} from 'lucide-react';
import {useApp} from './core';
import './workspace-notices.css';

const day=86400000;
export function WorkspaceNotices(){
 const {session}=useApp();
 const {id:userId,name,createdAt,scope}=session.user;
 const {id:companyId,name:companyName,status,plan,expiresAt}=session.company??{};
 const proxy=Boolean(session.proxy);
 const [message,setMessage]=useState<{text:string;expiry:boolean}|null>(null);

 useEffect(()=>{
  if(scope!=='TENANT'||proxy||!companyId)return;
  const now=Date.now();
  const notices:Array<{key:string;text:string;expiry:boolean}>=[];
  const age=now-Date.parse(String(createdAt??''));
  if(age>=0&&age<=30*day)notices.push({key:'tcw:first-login-welcome:'+userId,text:`Welcome to ${companyName||'your workspace'}, ${name.split(' ')[0]}!`,expiry:false});
  const remaining=Date.parse(String(expiresAt??''))-now;
  if(plan&&(status==='TRIAL'||status==='ACTIVE')&&remaining>0&&remaining<=(status==='TRIAL'?day:3*day)){
   const days=Math.ceil(remaining/day);
   notices.push({key:`tcw:plan-expiry:${userId}:${companyId}:${expiresAt}`,text:`${plan.charAt(0)+plan.slice(1).toLowerCase()}${status==='TRIAL'?' trial':' plan'} ends ${days===1?'within 24 hours':`in ${days} days`}.`,expiry:true});
  }
  let timer:ReturnType<typeof setTimeout>;
  function showNext(){
   while(notices.length){
    const notice=notices.shift()!;
    let shown=false;
    try{
     const previous=Number(localStorage.getItem(notice.key)||0);
     shown=notice.expiry?now-previous<day:previous>0;
    }catch{}
    if(!shown){
     setMessage(notice);
     timer=setTimeout(()=>{
      try{localStorage.setItem(notice.key,String(now))}catch{}
      showNext();
     },3000);
     return;
    }
   }
   setMessage(null);
  }
  // Defer storage writes until this effect is mounted, including in development Strict Mode.
  timer=setTimeout(showNext,0);
  return()=>{clearTimeout(timer);setMessage(null)};
 },[userId,name,createdAt,scope,companyId,companyName,status,plan,expiresAt,proxy]);

 if(!message)return null;
 return <aside className="workspace-timed-notice" role="status">
  {message.expiry?<Clock3 size={18} aria-hidden="true"/>:<Sparkles size={18} aria-hidden="true"/>}
  <span>{message.text}</span>
 </aside>;
}
