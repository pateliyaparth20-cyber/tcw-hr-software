import test from 'node:test';
import assert from 'node:assert/strict';
import {digest} from '../../packages/auth';
import {buildEmailHtml} from '../../packages/email';
import {finalizePayrollMonth} from '../../apps/api/src/payroll-service';
import {deliverFinalizedPayslipEmail,payslipEmailDeliveryConfigured,payslipMessage} from '../../apps/api/src/payslip-email-delivery';

const ids={tenant:'00000000-0000-4000-8000-000000000001',run:'00000000-0000-4000-8000-000000000002',employee:'00000000-0000-4000-8000-000000000003',user:'00000000-0000-4000-8000-000000000004',row:'00000000-0000-4000-8000-000000000005'};
const lockedAt=new Date('2026-12-06T04:00:00Z'),month='2026-11';
const email='owner@example.test';
const account={id:ids.user,employeeId:ids.employee,email,verifiedEmail:email};
const payload={runId:ids.run,month,lockedAt:lockedAt.toISOString(),employeeId:ids.employee,userId:ids.user,emailHash:digest(email),companyRevision:ids.tenant};

function configured(){
  process.env.PAYSLIP_EMAILS_ENABLED='true';
  process.env.EMAIL_OUTBOX_ENABLED='true';
  process.env.RESEND_API_KEY='test-not-a-real-key';
}
function unset(){
  delete process.env.PAYSLIP_EMAILS_ENABLED;
  delete process.env.EMAIL_OUTBOX_ENABLED;
  delete process.env.RESEND_API_KEY;
}
test('notification only exposes a fixed authenticated portal link, never payroll amounts',()=>{
  const message=payslipMessage(email),html=buildEmailHtml({...message,net:905601});
  assert.equal(message.to,email);
  assert.match(html,/https:\/\/employee\.techcyberwarrior\.in\/payroll/);
  assert.doesNotMatch(html,/905601|bank|credited|owner@example/);
});

test('finalize defaults to no email, queues atomically on opt-in, and never duplicates on re-finalize',async()=>{
  unset();
  assert.equal(payslipEmailDeliveryConfigured(),false);
  let run:any={id:ids.run,month,status:'REVIEW',lockedAt:null,items:[{employeeId:ids.employee}]},queued:any[]=[];
  const tx={$queryRaw:async()=>[],tenant:{findUnique:async()=>({status:'ACTIVE',payslipEmailEnabled:true,payslipEmailRevision:ids.tenant})},payrollRun:{findFirst:async()=>run,update:async()=>run={...run,status:'LOCKED',lockedAt}},attendancePeriodLock:{findUnique:async()=>({status:'LOCKED',id:'attendance'})},user:{findMany:async()=>[account]},outbox:{createMany:async(q:any)=>{queued.push(...q.data);return {count:q.data.length};}}};
  const db={$transaction:async(fn:any)=>{const before=run;try{return await fn(tx)}catch(e){run=before;throw e}}} as any;
  try{
    await assert.rejects(finalizePayrollMonth(db,ids.tenant,ids.run,'actor',{emailPayslips:true}),/not enabled/);
    assert.equal(run.status,'REVIEW');
    assert.equal((await finalizePayrollMonth(db,ids.tenant,ids.run,'actor')).payslipEmailsQueued,0);
    run={...run,status:'REVIEW',lockedAt:null};
    configured();
    assert.equal((await finalizePayrollMonth(db,ids.tenant,ids.run,'actor',{emailPayslips:true})).payslipEmailsQueued,1);
    assert.equal((await finalizePayrollMonth(db,ids.tenant,ids.run,'actor',{emailPayslips:true})).payslipEmailsQueued,0);
    assert.deepEqual(queued,[{tenantId:ids.tenant,kind:'PAYSLIP_EMAIL',payload}]);
  }finally{unset();}
});

test('delivery revalidates the locked revision, verifies recipient, retries with the same key and sends only a secure link',async()=>{
  configured();
  const row:any={id:ids.row,tenantId:ids.tenant,kind:'PAYSLIP_EMAIL',payload,createdAt:new Date(),sentAt:null,attempts:0};
  const dispatched:any[]=[];
  let runMatches=false,users=[account];
  const tx={$queryRaw:async()=>[],tenant:{findUnique:async()=>({status:'ACTIVE',payslipEmailEnabled:true,payslipEmailRevision:ids.tenant})},payrollRun:{findFirst:async(q:any)=>{assert.equal(q.where.lockedAt.toISOString(),payload.lockedAt);return runMatches?{id:ids.run}:null;}},payrollItem:{findFirst:async()=>({employeeId:ids.employee})},user:{findMany:async()=>users,count:async()=>1},outbox:{findUnique:async()=>row,update:async(q:any)=>{const attempts=q.data.attempts?.increment?row.attempts+1:q.data.attempts??row.attempts;Object.assign(row,q.data,{attempts});}}};
  const db={outbox:tx.outbox,$transaction:async(fn:any)=>fn(tx)} as any;
  const deliver=async(msg:any,key?:string)=>{dispatched.push([msg,key]);};
  try{
    await deliverFinalizedPayslipEmail(db,ids.row,deliver);
    assert.match(row.error,/reopened/);
    assert.equal(dispatched.length,0);
    row.attempts=0;runMatches=true;users=[{...account,email:'new@example.test',verifiedEmail:'new@example.test'}];
    await deliverFinalizedPayslipEmail(db,ids.row,deliver);
    assert.match(row.error,/email changed/);
    assert.equal(dispatched.length,0);
    row.attempts=0;users=[account];
    assert.equal(await deliverFinalizedPayslipEmail(db,ids.row,async(msg,key)=>{
      await deliver(msg,key);
      throw new Error('fixture ambiguous network response');
    }),'retry');
    assert.equal(row.attempts,1);
    assert.equal(await deliverFinalizedPayslipEmail(db,ids.row,deliver),'sent');
    await deliverFinalizedPayslipEmail(db,ids.row,deliver);
    assert.deepEqual(dispatched,[[payslipMessage(email),'tcw-outbox/'+ids.row],[payslipMessage(email),'tcw-outbox/'+ids.row]]);
  }finally{unset();}
});
