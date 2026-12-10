'use client';
import {PasswordField} from './password-field';
import React,{useEffect,useId,useRef,useState} from 'react';
import {ArrowRight,CheckCircle2,Clock3,Mail,MinusCircle,Phone} from 'lucide-react';
import {api,useApp} from './core';
import {OtpCode,OtpDialog,OtpDeliveryStatus,maskedOtpContact} from './otp-verification';

type ProfileContactChannel='email'|'whatsapp';

export function ProfileContactField({channel,value,verified,onVerified}:{channel:ProfileContactChannel;value:string;verified:boolean;onVerified:()=>void}){
 const {session}=useApp();
 const email=channel==='email',Icon=email?Mail:Phone;
 const label=email?'Email address':'WhatsApp mobile number';
 const [destination,setDestination]=useState(value),[password,setPassword]=useState('');
 const [challenge,setChallenge]=useState<{id:string;expiresInMinutes:number}|null>(null);
 const [open,setOpen]=useState(false),[resending,setResending]=useState(false);
 const [code,setCode]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{setDestination(value)},[value]);
 const inputId=useId(),inputRef=useRef<HTMLInputElement>(null);
 const normalize=(v:string)=>email?v.trim().toLowerCase():v.replace(/[ ()-]/g,'');
 const target=normalize(destination),changed=target!==normalize(value);
 const status=!target?'empty':verified&&!changed?'verified':'unverified';
 const statusText=status==='verified'?'Verified':status==='unverified'?'Unverified':'Not added';
 const StatusIcon=status==='verified'?CheckCircle2:status==='unverified'?Clock3:MinusCircle;
 const editingVerified=status==='verified';
 const action=email?(editingVerified?'Change email':changed&&verified?'Verify new email':'Verify email'):
  (editingVerified?'Change number':!target&&!value?'Add number':changed&&verified?'Verify new number':'Verify number');
 const inlineError=!open&&!!error;
 function handleAction(){
  if(editingVerified||!destination.trim()&&!value){inputRef.current?.focus();inputRef.current?.select();return;}
  start();
 }

 function start(){
  if(email?!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target):!/^\+[1-9]\d{7,14}$/.test(target)){
   setError(email?'Enter a valid email address.':'Enter a mobile number with its country code.');return;
  }
  setError('');setOpen(true);
 }
 function resetDialog(){
  setOpen(false);setChallenge(null);setPassword('');setCode('');setError('');setResending(false);
 }
 async function submit(event:React.FormEvent){
  event.preventDefault();event.stopPropagation();
  if(busy)return;
  if(!challenge||resending){
   if(!password){setError('Enter your current password.');return;}
   setBusy(true);setError('');
   try{
    const sent=await api('auth/profile-contact/request','POST',{channel,destination:target,currentPassword:password},session.csrf);
    setChallenge(sent);setCode('');setPassword('');setResending(false);
   }catch(failure){setError(failure instanceof Error?failure.message:'Unable to send the verification code.')}
   finally{setBusy(false)}
   return;
  }
  if(code.length!==6){setError('Enter all six digits of the verification code.');return;}
  setBusy(true);setError('');
  try{
   await api('auth/profile-contact/confirm','POST',{channel,destination:target,id:challenge.id,code},session.csrf);
   resetDialog();onVerified();
  }catch(failure){setError(failure instanceof Error?failure.message:'Unable to verify the code.')}
  finally{setBusy(false)}
 }
 return <div className="my-profile-contact">
  <div className="profile-contact-heading">
   <label htmlFor={inputId}>{label}</label>
  </div>
  <div className="profile-field-control"><Icon size={19} aria-hidden="true"/>
   <input ref={inputRef} id={inputId} aria-invalid={inlineError||undefined} aria-describedby={inputId+'-status'+(inlineError?' '+inputId+'-error':'')} type={email?'text':'tel'} inputMode={email?'email':'tel'} autoComplete={email?'email':'tel'} maxLength={email?200:30} value={destination} readOnly={open} placeholder={email?'name@example.com':'+91 98765 43210'} onChange={event=>{setDestination(event.target.value);setError('')}} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();if(changed||!verified)handleAction()}}}/>
  </div>
  <div className="profile-contact-foot" data-verification-state={status}>
   <span id={inputId+'-status'} className="profile-verification-badge" data-state={status} aria-live="polite"><StatusIcon size={14} aria-hidden="true"/>{statusText}</span>
   <button type="button" className="profile-contact-button" data-prominent={!editingVerified} onClick={handleAction}>{action}{!editingVerified&&<ArrowRight size={14} aria-hidden="true"/>}</button>
  </div>
  {inlineError&&<p id={inputId+'-error'} className="verification-error" role="alert">{error}</p>}
  {open&&<OtpDialog title={email?'Email OTP verification':'WhatsApp OTP verification'} onClose={()=>{if(!busy)resetDialog()}}>
   <form className="otp-dialog-form" onSubmit={submit} noValidate>{busy&&(!challenge||resending)?<OtpDeliveryStatus channels={email?'Email':'WhatsApp'}/>:<>
    {challenge&&!resending?<OtpCode label="Verification code" description={`Sent to ${maskedOtpContact(target)} · Expires in ${challenge.expiresInMinutes} minutes`} autoFocus value={code} invalid={!!error} onChange={next=>{setCode(next);setError('')}}/>:
     <label className="otp-password">Current password<PasswordField autoFocus autoComplete="current-password" maxLength={128} value={password} onChange={event=>{setPassword(event.target.value);setError('')}}/></label>}
    {error&&<p className="verification-error" role="alert">{error}</p>}
    <button className="otp-confirm" disabled={busy}>{challenge&&!resending?(busy?'Verifying…':'Verify'):'Send OTP'}</button>
    {challenge&&<button type="button" className="otp-resend" disabled={busy} onClick={()=>{setResending(!resending);setPassword('');setError('')}}>{resending?'Back to OTP':'Resend OTP'}</button>}
   </>}</form>
  </OtpDialog>}
 </div>;
}
