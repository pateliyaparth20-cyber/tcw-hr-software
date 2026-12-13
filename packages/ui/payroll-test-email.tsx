'use client';

import {useEffect,useRef,useState} from 'react';
import {Send} from 'lucide-react';
import {api,Modal,useApp,useData} from './core';

const path='payroll/payslip-test-email';
const messages={
 accepted:'Accepted By Email Provider. Check Your Inbox Or Junk Folder.',
 rejected:'The Email Provider Rejected The Test.',
 unconfirmed:'Email Acceptance Could Not Be Confirmed. Check Your Inbox Before Trying Again.',
 'not-sent':'Test Not Sent. Check Your Verified Email And Try Again.',
 sending:'The Test Is Being Submitted.',
};
type Attempt={status:keyof typeof messages;attemptedAt:string};
type Data={recipient:string|null;serviceReady:boolean;preview:{subject:string;text:string};lastAttempt:Attempt|null;retryAfter:string|null};
type Preview={recipient:string;content:Data['preview'];requestId:string};

export function PayrollTestEmail(){
 const {session}=useApp();
 const q=useData(path,true,false);
 const data=q.data as Data|undefined;
 const [preview,setPreview]=useState<Preview|null>(null);
 const [result,setResult]=useState<Attempt|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [tick,setTick]=useState(0);
 const pending=useRef(false);
 const next=data?.retryAfter?Date.parse(data.retryAfter):0;
 const cooldown=next>Date.now();
 useEffect(()=>{
  if(!next||next<=Date.now())return;
  const timer=window.setTimeout(()=>setTick(n=>n+1),next-Date.now()+100);
  return ()=>window.clearTimeout(timer);
 },[next,tick]);
 const close=()=>{if(!pending.current){setPreview(null);setError('')}};
 const open=()=>{
  if(!data?.recipient||!data.serviceReady||cooldown)return;
  setError('');setPreview({recipient:data.recipient,content:data.preview,requestId:crypto.randomUUID()});
 };
 async function send(){
  if(!preview||pending.current)return;
  pending.current=true;setBusy(true);setError('');setResult(null);
  try{
   const attempt=await api(path,'POST',{confirm:true,expectedEmail:preview.recipient,requestId:preview.requestId},session.csrf) as Attempt;
   setResult(attempt);setPreview(null);
  }catch(e){
   setError(e instanceof Error?e.message:'Could Not Confirm The Test Request.');
  }finally{
   await q.refetch();
   setBusy(false);pending.current=false;
  }
 }
 const last=result??data?.lastAttempt;
 const reason=!data?.recipient?'Verify Your Email In My Profile First.':!data.serviceReady?'Payroll Email Service Unavailable.':cooldown?'One Test Per Company Every Five Minutes.':'';
 return <div className="wf-heading" style={{borderTop:'1px solid var(--line, #e2e8f0)',paddingTop:14,marginTop:14}}>
  <div>
   <h3>Test Email</h3>
   <p>Send A Sample To Your Own Verified Email. No Payroll Run Or Employee Email.</p>
   {q.isError?<p role="alert">Unable To Load The Test Email Option. <button type="button" className="btn secondary small" onClick={()=>void q.refetch()}>Try Again</button></p>:q.isLoading?<p role="status">Checking Test Email Availability…</p>:reason&&<p>{reason}</p>}
   {last&&<p role="status">{messages[last.status]}</p>}
  </div>
  {!q.isError&&data&&<button type="button" className="btn secondary" disabled={busy||cooldown||!data.recipient||!data.serviceReady} onClick={open}><Send size={16} aria-hidden="true"/> Send Test Email</button>}
  {preview&&<Modal title="Send Test Email?" onClose={close}>
   <div className="modal-body">
    <p style={{overflowWrap:'anywhere'}}><strong>To:</strong> <span data-ui-verbatim>{preview.recipient}</span></p>
    <p><strong>Subject:</strong> <span data-ui-verbatim>{preview.content.subject}</span></p>
    <p data-ui-verbatim style={{overflowWrap:'anywhere'}}>{preview.content.text}</p>
    {error&&<p className="form-error" role="alert">{error}</p>}
   </div>
   <div className="form-footer">
    <button type="button" className="btn secondary" onClick={close} disabled={busy}>Cancel</button>
    <button type="button" className="btn primary" onClick={()=>void send()} disabled={busy||cooldown}>{busy?'Sending…':'Send Test Email'}</button>
   </div>
  </Modal>}
 </div>;
}
