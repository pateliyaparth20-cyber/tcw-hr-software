'use client';

import React,{useEffect,useRef,useState} from 'react';
import {Modal} from './core';
import './logout-dialog.css';

export function LogoutDialog({onClose,onLogout}:{onClose:()=>void;onLogout:()=>Promise<void>}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const cancelButton=useRef<HTMLButtonElement>(null);
 useEffect(()=>{cancelButton.current?.focus();},[]);
 async function confirm(){
  if(busy)return;
  setBusy(true);setError('');
  try{await onLogout();onClose();}
  catch(failure){setError(failure instanceof Error?failure.message:'Unable to log out. Please try again.');}
  finally{setBusy(false);}
 }
 return <Modal className="logout-dialog" title="Sign Out?" onClose={()=>{if(!busy)onClose()}}>
  <div className="logout-dialog-content" aria-busy={busy}>
   {error&&<p className="logout-dialog-error" role="alert">{error}</p>}
   <div className="logout-dialog-actions">
    <button type="button" ref={cancelButton} disabled={busy} onClick={onClose}>Cancel</button>
    <button type="button" disabled={busy} onClick={()=>void confirm()}>{busy?'Signing Out…':'Sign Out'}</button>
   </div>
  </div>
 </Modal>;
}
