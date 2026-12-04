'use client';
import {LoaderCircle} from 'lucide-react';

import React,{useId} from 'react';
import {createPortal} from 'react-dom';
import {Modal} from './core';
import './otp-verification.css';

export function OtpDialog({title,children,onClose}:{title:string;children:React.ReactNode;onClose:()=>void}){
 return createPortal(<Modal title={title} onClose={onClose} className="otp-dialog">
  {children}
 </Modal>,document.body);
}

export function OtpCode({label,description,value,onChange,invalid=false,autoFocus=false,autoComplete='one-time-code'}:{label:string;description:string;value:string;onChange:(value:string)=>void;invalid?:boolean;autoFocus?:boolean;autoComplete?:'one-time-code'|'off'}){
 const id=useId();
 return <div className="otp-code-field">
  <label htmlFor={id}>{label}</label><small id={id+'-hint'}>{description}</small>
  <div className="otp-code-control" data-invalid={invalid}>
   <input id={id} autoFocus={autoFocus} aria-describedby={id+'-hint'} aria-invalid={invalid} inputMode="numeric" autoComplete={autoComplete} value={value} onChange={event=>onChange(event.target.value.replace(/\D/g,'').slice(0,6))}/>
   <div className="otp-code-cells" aria-hidden="true">{Array.from({length:6},(_,index)=><span key={index} data-active={index===Math.min(value.length,5)}>{value[index]??''}</span>)}</div>
  </div>
 </div>;
}

export function maskedOtpContact(value:string){
 const at=value.indexOf('@');
 if(at>0)return value[0]+'•••'+value.slice(at);
 const number=value.replace(/[\s()-]/g,'');
 return number.slice(0,3)+' •••• '+number.slice(-3);
}

export function OtpDeliveryStatus({channels}:{channels:string}){
 return <div className="otp-delivery-status" role="status">
  <span className="otp-delivery-icon"><LoaderCircle size={21} aria-hidden="true"/></span>
  <div><strong>Sending verification code{channels.includes(' and ')?'s':''}</strong><small>{channels}</small></div>
 </div>;
}
