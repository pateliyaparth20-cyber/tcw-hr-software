'use client';
import React,{useEffect,useRef,useState} from 'react';
import {Check,Mail,Phone} from 'lucide-react';
import {api,useApp} from './core';
import {OtpCode,OtpDialog,maskedOtpContact} from './otp-verification';

type ProfileContactChannel='email'|'whatsapp';

export function ProfileContactField({channel,value,verified,onVerified}:{channel:ProfileContactChannel;value:string;verified:boolean;onVerified:()=>void}){
 const {session}=useApp();
 const email=channel==='email',Icon=email?Mail:Phone;
 const label=email?'Email address':'WhatsApp mobile number';
 const verifyLabel=email?'Verify email':'Verify number';
 const [editing,setEditing]=useState(false),[destination,setDestination]=useState(value),[password,setPassword]=useState('');
 const [challenge,setChallenge]=useState<{id:string;expiresInMinutes:number}|null>(null);
 const [otpOpen,setOtpOpen]=useState(false);
 const [code,setCode]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [resending,setResending]=useState(false);
 const contactInput=useRef<HTMLInputElement>(null);
 useEffect(()=>{if(editing)contactInput.current?.focus()},[editing]);
 const closeOtp=()=>{if(!busy){setOtpOpen(false);setResending(false);setPassword('');setError('')}};
 function cancelEdit(){
  setEditing(false);setDestination(value);setPassword('');setChallenge(null);setCode('');setError('');
 }
 async function issue(){
  if(busy)return;
  if(challenge&&!otpOpen){setOtpOpen(true);return;}
  const target=destination.trim(),number=target.replace(/[ ()-]/g,'');
  if(email?!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target):!/^\+[1-9]\d{7,14}$/.test(number)){
   setError(email?'Enter a valid email address.':'Enter a valid mobile number with country code.');return;
  }
  if(!password){setError('Enter your current password.');return;}
  setBusy(true);setError('');
  try{
   const sent=await api('auth/profile-contact/request','POST',{channel,destination:target,currentPassword:password},session.csrf);
   setDestination(target);setChallenge(sent);setOtpOpen(true);setCode('');setPassword('');setResending(false);
  }catch(failure){setError(failure instanceof Error?failure.message:'Unable to send the verification code.')}
  finally{setBusy(false)}
 }
 async function confirm(event:React.FormEvent){
  event.preventDefault();event.stopPropagation();
  if(busy||!challenge)return;
  if(resending){await issue();return;}
  if(code.length!==6){setError('Enter all six digits of the verification code.');return;}
  setBusy(true);setError('');
  try{
   await api('auth/profile-contact/confirm','POST',{channel,destination,id:challenge.id,code},session.csrf);
   setOtpOpen(false);setChallenge(null);setCode('');setEditing(false);onVerified();
  }catch(failure){setError(failure instanceof Error?failure.message:'Unable to verify the code.')}
  finally{setBusy(false)}
 }
 return <div className="my-profile-contact">
  <label><span>{label}</span><div className={'profile-field-control '+(editing?'':'readonly')}><Icon size={19}/><input ref={contactInput} type={email?'text':'tel'} inputMode={email?'email':'tel'} readOnly={!editing} autoComplete={email?'email':'tel'} maxLength={email?200:30} value={editing?destination:value} placeholder={email?'name@example.com':editing?'+919876543210':'No number added'} onChange={event=>{setDestination(event.target.value);setChallenge(null);setCode('');setError('')}} onKeyDown={event=>{if(editing&&event.key==='Enter'){event.preventDefault();void issue()}}}/></div></label>
  {editing?<div className="profile-contact-editor">
   {!challenge&&<label><span>Current password</span><input type="password" autoComplete="current-password" maxLength={128} value={password} onChange={event=>{setPassword(event.target.value);setError('')}} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();void issue()}}}/></label>}
   {!otpOpen&&error&&<p className="verification-error" role="alert">{error}</p>}
   <div className="profile-contact-editor-actions">
    <button type="button" className="my-profile-contact-action" disabled={busy} onClick={cancelEdit}>Cancel</button>
    <button type="button" className="btn primary" disabled={busy} onClick={()=>void issue()}>{busy?'Sending OTP…':challenge?'Enter OTP':verifyLabel}</button>
   </div>
  </div>:<div className="my-profile-contact-actions">
   {value&&<span className="my-profile-contact-status" data-verified={verified}>{verified?<Check size={11} aria-hidden="true"/>:null}{verified?'Verified':'Unverified'}</span>}
   <button type="button" className="my-profile-contact-action" onClick={()=>{setDestination(value);setEditing(true)}}>{email?(verified?'Change email':'Verify email'):(value?'Change number':'Add number')}</button>
  </div>}
  {otpOpen&&challenge&&<OtpDialog title={email?'Email OTP verification':'WhatsApp OTP verification'} onClose={closeOtp}>
   <form className="otp-dialog-form" onSubmit={confirm} noValidate>
    {resending?<label className="otp-password">Current password<input autoFocus type="password" autoComplete="current-password" value={password} maxLength={128} onChange={event=>{setPassword(event.target.value);setError('')}}/></label>:<OtpCode label="Verification code" description={`Sent to ${maskedOtpContact(destination)} · Expires in ${challenge.expiresInMinutes} minutes`} autoFocus value={code} invalid={!!error} onChange={next=>{setCode(next);setError('')}}/>}
    {error&&<p className="verification-error" role="alert">{error}</p>}
    <button className="otp-confirm" disabled={busy}>{busy?(resending?'Sending OTP…':'Verifying…'):(resending?'Send new OTP':'Verify')}</button>
    <button type="button" className="otp-resend" disabled={busy} onClick={()=>{setResending(!resending);setPassword('');setError('')}}>{resending?'Back to OTP':'Resend OTP'}</button>
   </form>
  </OtpDialog>}
 </div>;
}

