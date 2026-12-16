'use client';
import {PasswordField} from './password-field';
import React,{useEffect,useId,useRef,useState} from 'react';
import {CheckCircle2,CircleAlert,Mail,MinusCircle,Pencil} from 'lucide-react';
import {ProfileCountryCode,isProfilePhonePossible,profilePhoneTarget,splitProfilePhone} from './profile-phone-country';
import {api,useApp} from './core';
import {OtpCode,OtpDialog,OtpDeliveryStatus,maskedOtpContact} from './otp-verification';

type ProfileContactChannel='email'|'whatsapp';

export function ProfileContactField({channel,value,verified,onVerified,mobileLabel,hideEditButton=false}:{channel:ProfileContactChannel;value:string;verified:boolean;onVerified:()=>void;mobileLabel?:string;hideEditButton?:boolean}){
 const {session}=useApp();
 const email=channel==='email';
 const label=email?'Email address':(mobileLabel??'WhatsApp mobile number');
 const [destination,setDestination]=useState(value),[phone,setPhone]=useState(()=>splitProfilePhone(value)),[password,setPassword]=useState('');
 const [challenge,setChallenge]=useState<{id:string;expiresInMinutes:number}|null>(null);
 const [verificationTarget,setVerificationTarget]=useState<string|null>(null),[resending,setResending]=useState(false);
 const open=verificationTarget!==null;
 const [code,setCode]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{if(email)setDestination(value);else setPhone(splitProfilePhone(value));},[email,value]);
 const inputId=useId(),inputRef=useRef<HTMLInputElement>(null);
 const presentValue=email?destination:phone.local;
 const normalizeEmail=(v:string)=>v.trim().toLowerCase();
 const target=email?normalizeEmail(destination):profilePhoneTarget(phone);
 const changed=target!==(email?normalizeEmail(value):value.replace(/[\s()-]/g,''));
 const status=!target?'empty':verified&&!changed?'verified':'unverified';
 const statusText=status==='verified'?'Verified':status==='unverified'?'Unverified':'Not added';
 const StatusIcon=status==='verified'?CheckCircle2:MinusCircle;
 const changeAction=email?'Change email':'Change number';
 const verifyAction=email?(changed&&verified?'Verify new email':'Verify email'):
  (changed&&verified?'Verify new number':'Verify number');
 const canVerify=status==='unverified';
 const inlineError=!open&&!!error;
 function focusContact(){inputRef.current?.focus();inputRef.current?.select();}

 function start(){
  if(email?!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target):!isProfilePhonePossible(target)){
   setError(email?'Enter a valid email address.':'Enter a valid mobile number for the selected country.');return;
  }
  setError('');setVerificationTarget(target);
 }
 function resetDialog(){
  setVerificationTarget(null);setChallenge(null);setPassword('');setCode('');setError('');setResending(false);
 }
 function cancelVerification(){
  if(busy)return;
  resetDialog();
  if(email)setDestination(value);else setPhone(splitProfilePhone(value));
  requestAnimationFrame(()=>inputRef.current?.focus());
 }
 async function submit(event:React.FormEvent){
  event.preventDefault();event.stopPropagation();
  if(busy||!verificationTarget)return;
  if(!challenge||resending){
   if(!password){setError('Enter your current password.');return;}
   setBusy(true);setError('');
   try{
    const sent=await api('auth/profile-contact/request','POST',{channel,destination:verificationTarget,currentPassword:password},session.csrf);
    setChallenge(sent);setCode('');setPassword('');setResending(false);
   }catch(failure){setError(failure instanceof Error?failure.message:'Unable to send the verification code.')}
   finally{setBusy(false)}
   return;
  }
  if(code.length!==6){setError('Enter all six digits of the verification code.');return;}
  setBusy(true);setError('');
  try{
   await api('auth/profile-contact/confirm','POST',{channel,destination:verificationTarget,id:challenge.id,code},session.csrf);
   resetDialog();onVerified();
  }catch(failure){setError(failure instanceof Error?failure.message:'Unable to verify the code.')}
  finally{setBusy(false)}
 }
 return <div className="my-profile-contact">
  <div className="profile-contact-heading">
   <label htmlFor={inputId}>{label}</label>
  </div>
  <div className={'profile-field-control profile-contact-control'+(hideEditButton?' profile-contact-inline-value-row':'')}>
   {email?<Mail className="profile-contact-leading-icon" size={18} aria-hidden="true"/>:<ProfileCountryCode phone={phone} disabled={open} onSelect={(country,dial)=>{setPhone(current=>({...current,country,dial}));setError('');requestAnimationFrame(()=>inputRef.current?.focus())}}/>}
   <input ref={inputRef} id={inputId} aria-invalid={inlineError||undefined} aria-describedby={inputId+'-status'+(inlineError?' '+inputId+'-error':'')} type={email?'text':'tel'} inputMode={email?'email':'tel'} autoComplete={email?'email':'tel-national'} maxLength={email?200:30} value={presentValue} readOnly={open} placeholder={email?'name@example.com':'Mobile number'} onChange={event=>{
    const input=event.target.value;
    if(email)setDestination(input);
    else if(input.trim().startsWith('+')&&input.replace(/[^0-9]/g,'').length>=7)setPhone(splitProfilePhone(input));
    else setPhone(current=>({...current,local:input.replace(/[^0-9]/g,'')}));
    setError('');
   }} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();if(canVerify&&!open)start()}}}/>
   {email&&presentValue&&<span className="profile-contact-email-copy" aria-hidden="true" onClick={focusContact}>{presentValue.split('@')[0]}{presentValue.includes('@')&&<><wbr/>{presentValue.slice(presentValue.indexOf('@'))}</>}</span>}
   <div className={'profile-contact-icons'+(hideEditButton?' profile-contact-inline-value':'')}>
    <span id={inputId+'-status'} className="sr-only" aria-live="polite">{statusText}</span>
    {canVerify?<button type="button" className="profile-contact-icon-button profile-contact-alert-button" data-state={status} aria-label={verifyAction} title={`Unverified · ${verifyAction}`} disabled={open} onClick={start}><CircleAlert size={18} aria-hidden="true"/></button>:
     <span className="profile-contact-status-icon" data-state={status} title={statusText}><StatusIcon size={17} aria-hidden="true"/></span>}
    {!hideEditButton&&<button type="button" className="profile-contact-icon-button" aria-label={changeAction} title={changeAction} disabled={open} onClick={focusContact}><Pencil size={17} aria-hidden="true"/></button>}
   </div>
  </div>
  {inlineError&&<p id={inputId+'-error'} className="verification-error" role="alert">{error}</p>}
  {open&&<OtpDialog title={email?'Email OTP verification':'WhatsApp OTP verification'} onClose={cancelVerification}>
   <form className="otp-dialog-form" onSubmit={submit} noValidate>{busy&&(!challenge||resending)?<OtpDeliveryStatus channels={email?'Email':'WhatsApp'}/>:<>
    {challenge&&!resending?<OtpCode label="Verification code" description={`Sent to ${maskedOtpContact(verificationTarget)} · Expires in ${challenge.expiresInMinutes} minutes`} autoFocus value={code} invalid={!!error} onChange={next=>{setCode(next);setError('')}}/>:
     <label className="otp-password">Current password<PasswordField autoFocus autoComplete="current-password" maxLength={128} value={password} onChange={event=>{setPassword(event.target.value);setError('')}}/></label>}
    {error&&<p className="verification-error" role="alert">{error}</p>}
    <button className="otp-confirm" disabled={busy}>{challenge&&!resending?(busy?'Verifying…':'Verify'):'Send OTP'}</button>
    {challenge&&<button type="button" className="otp-resend" disabled={busy} onClick={()=>{setResending(!resending);setPassword('');setError('')}}>{resending?'Back to OTP':'Resend OTP'}</button>}
   </>}</form>
  </OtpDialog>}
 </div>;
}
