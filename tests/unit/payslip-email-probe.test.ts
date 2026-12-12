import assert from 'node:assert/strict';
import test from 'node:test';
import {runPayslipEmailProbe} from '../../packages/email/payslip-probe';

const inbox='owner-test@example.test';
const receipt='00000000-0000-4000-8000-000000000001';
const stamp='2026-12-12T07:00:00.000Z';
const now=Date.parse(stamp)+500;
const confirm=['send',stamp,'--confirm-approved-inbox'];
const env={PAYSLIP_PROBE_APPROVED_TO:inbox,RESEND_API_KEY:'provider-fixture'};
const never=async()=>{assert.fail('unexpected external request');};

test('preview matches the authorized recipient, works without credentials and never sends',async()=>{
  const result=await runPayslipEmailProbe(['preview'],{PAYSLIP_PROBE_APPROVED_TO:inbox},never);
  assert.equal(result.to,inbox);
  assert.match(result.text??'',/No payslip was generated/);
});

test('fails closed without an approved inbox, explicit confirmation, fresh timestamp and Resend key',async()=>{
  for(const [args,e] of [
    [confirm,{}],[confirm,{...env,PAYSLIP_PROBE_APPROVED_TO:'one@example.test,two@example.test'}],
    [confirm,{PAYSLIP_PROBE_APPROVED_TO:inbox,SMTP_HOST:'smtp.example.test'}],
    [['send',stamp],env],[['send',stamp,'--confirm-approved-inbox','extra@example.test'],env],
    [['send','2026-12-11T07:00:00.000Z','--confirm-approved-inbox'],env],
  ] as const)await assert.rejects(runPayslipEmailProbe(args,e,never,now));
});

test('synthetic provider exercises the sender, safe content, stable retry key and receipt statuses',async()=>{
  const keys=new Set<string>();
  let event='sent';
  const provider:typeof fetch=async(url,options)=>{
    const headers=new Headers(options?.headers);
    assert.equal(headers.get('authorization'),'Bearer provider-fixture');
    if(options?.method==='POST'){
      assert.equal(url,'https://api.resend.com/emails');
      keys.add(headers.get('Idempotency-Key')!);
      const msg=JSON.parse(String(options.body));
      assert.deepEqual(Object.keys(msg).sort(),['from','html','subject','text','to']);
      assert.deepEqual(msg.to,[inbox]);
      assert.equal(msg.from,'TCW HR Software <noreply@techcyberwarrior.in>');
      assert.match(msg.html,/No payslip was generated/);
      assert.ok(msg.html.includes('href="https://employee.techcyberwarrior.in/payroll"'));
      assert.doesNotMatch(msg.text,/₹|INR|Password|Attachment/);
      return Response.json({id:receipt});
    }
    assert.equal(url,'https://api.resend.com/emails/'+receipt);
    return Response.json({id:receipt,to:[inbox],subject:'TCW Payslip Email Delivery Test',last_event:event});
  };
  for(let i=0;i<2;i++)assert.deepEqual(await runPayslipEmailProbe(confirm,env,provider,now),{status:'accepted',id:receipt,inboxVerified:false});
  assert.equal(keys.size,1);
  assert.ok([...keys][0]!.startsWith('tcw-payslip-probe/'));
  assert.deepEqual(await runPayslipEmailProbe(['status',receipt],env,provider),{status:'sent',id:receipt,inboxVerified:false});
  event='delivered';
  assert.deepEqual(await runPayslipEmailProbe(['status',receipt],env,provider),{status:'recipient-server-accepted',id:receipt,inboxVerified:false});
  event='bounced';
  assert.deepEqual(await runPayslipEmailProbe(['status',receipt],env,provider),{status:'bounced',id:receipt,inboxVerified:false});
});

test('rejects bad receipts and hides mismatched provider content',async()=>{
  await assert.rejects(runPayslipEmailProbe(confirm,env,async()=>Response.json({id:'not-a-receipt'}),now),/valid receipt/);
  await assert.rejects(runPayslipEmailProbe(confirm,env,async()=>Response.json({secret:'Never print'}, {status:429}),now),e=>e instanceof Error&&/HTTP 429/.test(e.message)&&!/Never print/.test(e.message));
  await assert.rejects(runPayslipEmailProbe(['status',receipt],env,async()=>Response.json({id:receipt,to:['other@example.test'],subject:'TCW Payslip Email Delivery Test',last_event:'delivered'})),e=>e instanceof Error&&/does not match/.test(e.message)&&!/other@example.test/.test(e.message));
});
