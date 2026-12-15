'use client';
import {useRef,useState} from 'react';
import {api,Confirm,useData} from './core';

type State='ACTIVE'|'CANCELLATION_PENDING'|'CANCELLED'|'UNAVAILABLE';
const route='subscription/trial-autopay-cancellation';
export function useTrialAutoPayCancellation(enabled:boolean,csrf:string){
 const info=useData(route,enabled,false),[latest,setLatest]=useState<State|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[confirm,setConfirm]=useState(false);
 const lock=useRef(false);
 const state=latest??(info.data?.state as State|undefined);
 async function update(action:'CANCEL'|'VERIFY'){
  if(lock.current)return;
  lock.current=true;setBusy(true);setError('');
  try{
   const value=await api(route,'POST',action==='CANCEL'?{action,confirm:true}:{action},csrf);
   if(value?.state!=='CANCELLATION_PENDING'&&value?.state!=='CANCELLED')throw new Error('Status Could Not Be Checked.');
   setLatest(value.state);setConfirm(false);
  }catch{
   setConfirm(false);setError('Could Not Confirm AutoPay Status. Check Again Before Making Another Payment.');
  }finally{lock.current=false;setBusy(false);}
 }
 const text=state==='CANCELLED'?'Trial AutoPay Turned Off':state==='CANCELLATION_PENDING'?'Trial AutoPay Cancellation Pending':
  state==='ACTIVE'?'Trial AutoPay Set Up':'Checking Trial AutoPay';
 const action=state==='ACTIVE'?<button type="button" className="btn secondary" disabled={busy} onClick={()=>setConfirm(true)}>Turn Off Trial AutoPay</button>:
  state==='CANCELLATION_PENDING'||error?<button type="button" className="btn secondary" disabled={busy} onClick={()=>void update('VERIFY')}>Check Cancellation Status</button>:
  !state&&info.error?<button type="button" className="btn secondary" onClick={()=>void info.refetch()}>Retry AutoPay Status</button>:null;
 const message=state==='CANCELLATION_PENDING'?'New automatic charges are blocked here. Razorpay confirmation is pending. A payment already sent may still complete.':
  state==='CANCELLED'?'Razorpay confirmed cancellation. Your current trial or paid access still ends on its original date.':null;
 const modal=confirm?<Confirm title="Turn Off Trial AutoPay?" description="New automatic charges will be blocked. A payment already sent may still complete. Your current trial or paid access keeps its original end date."
  onClose={()=>setConfirm(false)} onConfirm={()=>update('CANCEL')}/>:null;
 return {state,text,action,message,modal,error};
}
