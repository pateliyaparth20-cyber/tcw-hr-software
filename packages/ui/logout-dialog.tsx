'use client';

import React,{useEffect,useRef,useState} from 'react';
import {LogOut} from 'lucide-react';
import {Modal} from './core';
import './logout-dialog.css';

export function LogoutDialog({onClose,onLogout}:{onClose:()=>void;onLogout:()=>Promise<void>}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const staySignedIn=useRef<HTMLButtonElement>(null);
 useEffect(()=>{staySignedIn.current?.focus();},[]);
 async function confirm(){
  if(busy)return;
  setBusy(true);setError('');
  try{await onLogout();onClose();}
  catch(failure){setError(failure instanceof Error?failure.message:'Unable to log out. Please try again.');}
  finally{setBusy(false);}
 }
 return <Modal className="logout-dialog" title="Log out?" onClose={()=>{if(!busy)onClose()}}>
  <div className="logout-dialog-content" aria-busy={busy}>
   <div className="logout-dialog-icon" aria-hidden="true"><LogOut size={22}/></div>
   <p>You’ll need to sign in again to use TCW HR Software on this device.</p>
   {error&&<p className="logout-dialog-error" role="alert">{error}</p>}
   <div className="logout-dialog-actions">
    <button type="button" ref={staySignedIn} disabled={busy} onClick={onClose}>Stay signed in</button>
    <button type="button" disabled={busy} onClick={()=>void confirm()}>{busy?'Logging out…':'Log out'}</button>
   </div>
  </div>
 </Modal>;
}
