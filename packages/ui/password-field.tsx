'use client';
import React,{useId,useState} from 'react';
import {Eye,EyeOff,LockKeyhole} from 'lucide-react';
import './password-field.css';

type PasswordFieldProps=Omit<React.ComponentProps<'input'>,'type'> & {entry?:boolean};

export function PasswordField({entry=false,id,...input}:PasswordFieldProps){
 const generatedId=useId();
 const fieldId=id??generatedId;
 const [visible,setVisible]=useState(false);
 const toggleLabel=visible?'Hide password':'Show password';
 return <span className={entry?'entry-password-control':'password-field'}>
  {entry&&<LockKeyhole size={18} aria-hidden="true"/>}
  <input {...input} id={fieldId} type={visible?'text':'password'}/>
  <button type="button" aria-controls={fieldId} aria-pressed={visible} aria-label={toggleLabel} title={toggleLabel} onClick={()=>setVisible(v=>!v)}>
   {visible?<EyeOff size={18} aria-hidden="true"/>:<Eye size={18} aria-hidden="true"/>}
  </button>
 </span>;
}
