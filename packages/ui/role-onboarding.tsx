'use client';
import React,{useEffect,useRef,useState} from 'react';
import {ShieldCheck} from 'lucide-react';
import {api,clearLocalSessionState,LogoImage,TCW_PRODUCT_LOGO,useApp} from './core';
import {OtpCode,OtpDeliveryStatus} from './otp-verification';

type Challenge={id:string;resendAfterSeconds:number;emailHint:string;phoneHint:string};

export function RoleOnboarding({onVerified}:{onVerified:()=>void}){
 const {session}=useApp();
 const started=useRef(false),busyRef=useRef(false),url='auth/role-onboarding';
 const [challenge,setChallenge]=useState<Challenge|null>(null);
 const [emailCode,setEmailCode]=useState(''),[whatsappCode,setWhatsappCode]=useState('');
 const [busy,setBusy]=useState(false),[delivering,setDelivering]=useState(false),[error,setError]=useState('');
 const [resendAt,setResendAt]=useState(0),[seconds,setSeconds]=useState(0);

 async function request(resend:boolean){
  if(busyRef.current)return;
  busyRef.current=true;setBusy(true);setDelivering(true);setError('');
  try{
   const next:Challenge=await api(url+'/request','POST',{resend},session.csrf);
   setChallenge(next);setEmailCode('');setWhatsappCode('');
   setResendAt(Date.now()+next.resendAfterSeconds*1000);
  }catch(failure){
   setError(failure instanceof Error?failure.message:'Unable to send verification codes.');
   if([429,503].includes(Number((failure as {status?:number})?.status)))setResendAt(Date.now()+60000);
  }finally{busyRef.current=false;setBusy(false);setDelivering(false)}
 }
 useEffect(()=>{if(!started.current){started.current=true;void request(false)}},[]);
 useEffect(()=>{
  const tick=()=>setSeconds(Math.max(0,Math.ceil((resendAt-Date.now())/1000)));
  tick();
  if(resendAt>Date.now()){const timer=window.setInterval(tick,500);return()=>window.clearInterval(timer);}
 },[resendAt]);
 async function confirm(event:React.FormEvent){
  event.preventDefault();
  if(!challenge||busyRef.current)return;
  if(emailCode.length!==6||whatsappCode.length!==6){setError('Enter both six-digit verification codes.');return;}
  busyRef.current=true;setBusy(true);setError('');
  try{await api(url+'/confirm','POST',{id:challenge.id,emailCode,whatsappCode},session.csrf);onVerified();}
  catch(failure){setError(failure instanceof Error?failure.message:'Unable to verify your contacts.');}
  finally{busyRef.current=false;setBusy(false)}
 }
 async function signOut(){
  try{await api('auth/logout','POST',{},session.csrf)}
  finally{clearLocalSessionState();window.location.assign('/login')}
 }
 return <main className="mandatory-overlay" aria-labelledby="role-onboarding-title">
  <section className="mandatory-card role-onboarding-card">
   <div className="auth-text-brand first-login-brand"><LogoImage src={session.company?.logo||TCW_PRODUCT_LOGO} alt="Company logo"/><span><strong>{session.company?.name||'TCW HR Software'}</strong></span></div>
   <h2 id="role-onboarding-title"><ShieldCheck size={22} aria-hidden="true"/> Verify your contacts</h2>
   <form className="otp-dialog-form" onSubmit={confirm} noValidate>
    {delivering?<OtpDeliveryStatus channels="Email and WhatsApp"/>:<>{challenge&&<>
     <OtpCode label="Email code" description={'Sent to '+challenge.emailHint} value={emailCode} onChange={setEmailCode} autoFocus/>
     <OtpCode label="WhatsApp code" description={'Sent to '+challenge.phoneHint} value={whatsappCode} onChange={setWhatsappCode} autoComplete="off"/>
    </>}
    {error&&<p className="verification-error" role="alert">{error}</p>}
    {challenge&&<button className="otp-confirm" disabled={busy}>{busy?'Please wait…':'Verify and continue'}</button>}
    <button type="button" className="otp-resend" disabled={busy||seconds>0} onClick={()=>void request(Boolean(challenge))}>{seconds>0?`Resend OTP in ${seconds}s`:challenge?'Resend OTP':'Send OTP'}</button></>}
    <button type="button" className="otp-resend" onClick={()=>void signOut()}>Sign out</button>
   </form>
  </section>
 </main>;
}
