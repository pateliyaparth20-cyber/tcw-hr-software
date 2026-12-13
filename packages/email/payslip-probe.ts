import {createHash} from 'node:crypto';
import {z} from 'zod';
import {buildEmailHtml,requestResendEmail} from './index';

const subject='TCW Payslip Email Delivery Test';
const text='This is a test of TCW HR Software email delivery. No payslip was generated. This message contains no employee or salary data. Employee portal: https://employee.techcyberwarrior.in/payroll';
const envEmail=z.email().max(254);
const receiptId=z.uuid();
const probePayload=(to:string)=>({type:'PAYSLIP_EMAIL_TEST',to,subject,text});
const utcTimestamp=z.iso.datetime();
export const payslipTestPreview={subject,text} as const;

/** Shares the sender and provider transport with the production payroll email path. */
export async function submitPayslipTestEmail(to:string,apiKey:string,idempotencyKey:string,request=fetch){
  const payload=probePayload(to);
  try{
    const response=await requestResendEmail(payload,buildEmailHtml(payload),apiKey,idempotencyKey,request);
    if(!response.ok){
      return response.status>=400&&response.status<500&&![408,409].includes(response.status)?'rejected':'unconfirmed';
    }
    const parsed=z.object({id:receiptId}).safeParse(await safeBody(response));
    return parsed.success?'accepted':'unconfirmed';
  }catch{return 'unconfirmed';}
}


/** No DB, no payroll flags, no SMTP fallback and no address from the command line. */
export async function runPayslipEmailProbe(args:readonly string[],env:NodeJS.ProcessEnv,request=fetch,now=Date.now()){
  const [command,arg,extra,...remaining]=args;
  const to=envEmail.safeParse(env.PAYSLIP_PROBE_APPROVED_TO?.trim());
  if(!to.success)throw new Error('Configure PAYSLIP_PROBE_APPROVED_TO with one explicitly approved test inbox.');
  const recipient=to.data;
  const payload=probePayload(recipient);
  if(command==='preview'&&args.length===1)return {status:'preview',to:recipient,subject,text};
  const apiKey=env.RESEND_API_KEY?.trim();
  if(!apiKey)throw new Error('A Resend API credential is required; no request was made.');
  if(command==='send'&&args.length===3&&extra==='--confirm-approved-inbox'&&!remaining.length){
    const stamp=utcTimestamp.safeParse(arg);
    const age=stamp.success?now-Date.parse(stamp.data):NaN;
    if(!(age>=0&&age<23*60*60*1000))throw new Error('Provide this authorized attempt’s UTC ISO timestamp, less than 23 hours old.');
    // Reusing the timestamp for this inbox makes timeout retries idempotent
    // without ever retrying beyond the provider's 24-hour dedupe window.
    const key='tcw-payslip-probe/'+createHash('sha256').update(JSON.stringify([recipient,new Date(arg!).toISOString()])).digest('hex');
    const response=await providerRequest(()=>requestResendEmail(payload,buildEmailHtml(payload),apiKey,key,request));
    const parsed=z.object({id:receiptId}).safeParse(await safeBody(response));
    if(!parsed.success)throw new Error('Resend did not return a valid receipt. If retried, use the same timestamp.');
    return {status:'accepted',id:parsed.data.id,inboxVerified:false};
  }
  if(command==='status'&&args.length===2){
    const id=receiptId.safeParse(arg);
    if(!id.success)throw new Error('Provide the probe receipt UUID.');
    const response=await providerRequest(()=>request('https://api.resend.com/emails/'+id.data,{redirect:'error',signal:AbortSignal.timeout(20000),headers:{Authorization:`Bearer ${apiKey}`}}));
    const parsed=z.object({id:receiptId,to:z.array(z.string()),subject:z.string(),last_event:z.string()}).safeParse(await safeBody(response));
    if(!parsed.success||parsed.data.id!==id.data||parsed.data.to.length!==1||parsed.data.to[0]!==recipient||parsed.data.subject!==subject)
      throw new Error('The provider receipt does not match this approved inbox and test subject.');
    const {last_event:event}=parsed.data;
    const known=['bounced','complained','delivery_delayed','failed','suppressed','sent','opened','clicked'];
    const status=event==='delivered'?'recipient-server-accepted':known.includes(event)?event:'provider-status-unknown';
    return {status,id:id.data,inboxVerified:false};
  }
  throw new Error('Use preview, send <UTC ISO timestamp> --confirm-approved-inbox, or status <receipt UUID>.');
}
async function providerRequest(request:()=>Promise<Response>){
  let response:Response;
  try{response=await request();}catch{throw new Error('Resend network request failed. Do not infer delivery; use the same authorized timestamp for any send retry.');}
  if(!response.ok)throw new Error(`Resend request failed (HTTP ${response.status}); no delivery was verified.`);
  return response;
}
async function safeBody(response:Response){
  try{return await response.json();}catch{return null;}
}
