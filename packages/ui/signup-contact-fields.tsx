'use client';
import React,{useId,useRef,useState} from 'react';
import {CircleAlert,Mail} from 'lucide-react';
import {ProfileCountryCode,isProfilePhonePossible,profilePhoneTarget,splitProfilePhone,type ProfilePhone} from './profile-phone-country';

export function SignupContactFields({email,onEmailChange,onPhoneChange,otpRequired,disabled}:{email:string;onEmailChange:(email:string)=>void;onPhoneChange:(phone:string,possible:boolean)=>void;otpRequired:boolean;disabled:boolean}){
 const emailId=useId(),phoneId=useId();
 const input=useRef<HTMLInputElement>(null);
 const [phone,setPhone]=useState(()=>splitProfilePhone(''));
 function changePhone(next:ProfilePhone){
  setPhone(next);
  const international=profilePhoneTarget(next);
  onPhoneChange(international,isProfilePhonePossible(international));
 }
 function verificationIcon(label:string){return otpRequired?<button type="button" className="profile-contact-icon-button profile-contact-alert-button" title={`Unverified · ${label}`} aria-label={label} aria-haspopup="dialog" disabled={disabled} onClick={event=>event.currentTarget.form?.requestSubmit()}><CircleAlert size={18} aria-hidden="true"/></button>:null}
 return <>
  <div className="signup-contact-field">
   <label htmlFor={emailId}>Email address</label>
   <div className="entry-field-control signup-contact-control">
    <Mail aria-hidden="true"/>
    <input id={emailId} name="ownerEmail" type="email" required maxLength={200} value={email} onChange={event=>onEmailChange(event.target.value)} autoComplete="email" placeholder="name@example.com" disabled={disabled}/>
    {verificationIcon('Verify email')}
   </div>
  </div>
  <div className="signup-contact-field">
   <label htmlFor={phoneId}>Mobile number</label>
   <div className="entry-field-control signup-contact-control">
    <ProfileCountryCode phone={phone} disabled={disabled} onSelect={(country,dial)=>{changePhone({...phone,country,dial});requestAnimationFrame(()=>input.current?.focus())}}/>
    <input ref={input} id={phoneId} name="phone" type="tel" required maxLength={30} value={phone.local} onChange={event=>{
     const next=event.target.value;
     if(next.trim().startsWith('+')&&next.replace(/[^0-9]/g,'').length>=7)changePhone(splitProfilePhone(next));
     else changePhone({...phone,local:next.replace(/[^0-9]/g,'')});
    }} autoComplete="tel-national" inputMode="tel" placeholder="Mobile number" disabled={disabled}/>
    {verificationIcon('Verify mobile number')}
   </div>
  </div>
 </>;
}
