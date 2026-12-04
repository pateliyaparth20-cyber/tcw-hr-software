'use client';
import {PasswordField} from './password-field';
import React,{useEffect,useState} from 'react';
import {Check,Mail,Phone} from 'lucide-react';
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
 const target=email?destination.trim().toLowerCase():destination.replace(/[ ()-]/g,'');
 const changed=target!==value;
 const action=email?(verified?'Change email':'Verify email'):(value?'Change number':'Add number');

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
  <label><span>{label}</span><div className="profile-field-control"><Icon size={19}/><input type={email?'text':'tel'} inputMode={email?'email':'tel'} autoComplete={email?'email':'tel'} maxLength={email?200:30} value={destination} readOnly={open} placeholder={email?'name@example.com':'+91 98765 43210'} onChange={event=>{setDestination(event.target.value);setError('')}} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();if(changed||!verified)start()}}}/></div></label>
  <div className="my-profile-contact-actions">
   {value&&!changed&&<span className="my-profile-contact-status" data-verified={verified}>{verified?<Check size={11} aria-hidden="true"/>:null}{verified?'Verified':'Unverified'}</span>}
   {(!verified||changed)&&<button type="button" className="my-profile-contact-action" onClick={start}>{action}</button>}
  </div>
  {!open&&error&&<p className="verification-error" role="alert">{error}</p>}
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
