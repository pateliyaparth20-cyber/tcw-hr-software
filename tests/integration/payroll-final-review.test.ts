import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {digest} from '../../packages/auth';
import {roleDefinitions} from '../../packages/permissions';
import {createApp} from '../../apps/api/src/app';
import {embeddedDatabase} from '../helpers/database';

test('bank payout requires the current reviewed batch before sending through either adapter',async()=>{
  Object.assign(process.env,{
    APP_ORIGINS:'http://127.0.0.1:3050',
    CONFIG_ENCRYPTION_KEY:'synthetic-payroll-fixture-only-123456789',
    BANK_PAYOUT_CONNECTORS_JSON:JSON.stringify({QA_BANK:{label:'Fixture',url:'https://bank-adapter.example.test/v1'}}),
  });
  const dbFixture=await embeddedDatabase(), db=dbFixture.db;
  const originalFetch=globalThis.fetch;
  const requests:{url:string;amount:number;account:string;reference:string|null}[]=[];
  globalThis.fetch=async(input,init)=>{
    const url=String(input instanceof Request?input.url:input);
    if(new URL(url).hostname==='127.0.0.1')return originalFetch(input,init);
    const valid=['https://api.razorpay.com/v1/payouts','https://bank-adapter.example.test/v1/payouts'];
    assert.ok(valid.includes(url),'unexpected outbound request');
    assert.equal(init?.method,'POST');
    const payload=JSON.parse(String(init?.body));
    const headers=new Headers(init?.headers);
    const reference=payload.reference_id??payload.reference;
    requests.push({url,amount:payload.amount,account:payload.fund_account?.bank_account?.account_number??payload.beneficiary?.accountNumber,reference:headers.get('X-Payout-Idempotency')??headers.get('Idempotency-Key')});
    return Response.json({id:'synthetic-'+reference,status:'processing',reference_id:reference,amount:payload.amount,currency:payload.currency});
  };
  let app:Awaited<ReturnType<typeof createApp>>|undefined;
  try{
    const role=await db.role.create({data:roleDefinitions.find(r=>r.code==='HR_ADMIN')!});
    app=await createApp(db);await app.app.listen(0,'127.0.0.1');
    const base='http://127.0.0.1:'+app.app.getHttpServer().address().port+'/api/';
    for(const [i,provider] of ['RAZORPAYX','BANK_API'].entries()){
      const tenant=await db.tenant.create({data:{code:provider,name:'Fixture '+provider,status:'ACTIVE',plan:'ENTERPRISE',currency:'INR'}});
      const admin=await db.user.create({data:{tenantId:tenant.id,roleId:role.id,name:'Test approver',email:'approver-'+i+'@example.test',passwordHash:'unused',active:true,mustChangePassword:false}});
      const csrf=randomUUID(),raw=randomUUID();
      await db.session.create({data:{tenantId:tenant.id,userId:admin.id,tokenHash:digest(raw),csrf,expiresAt:new Date(Date.now()+86400000),ip:'127.0.0.1',userAgent:'Fixture'}});
      const headers={Cookie:'tcw_hr_session_v2='+raw,'X-CSRF-Token':csrf,'X-PeopleOS-Portal':'TENANT',Origin:'http://127.0.0.1:3050','Content-Type':'application/json'};
      const call=async(path:string,status:number,method='GET',body?:unknown)=>{
        const response=await fetch(base+path,{method,headers,...(body?{body:JSON.stringify(body)}:{})});
        const value=await response.json();assert.equal(response.status,status,JSON.stringify(value));return value;
      };
      await call('payroll-payment-settings',200,'PUT',{provider,bankName:provider==='BANK_API'?'QA_BANK':'',accountLabel:'Fixture',mode:'NEFT',enabled:true,expectedRevision:0,confirm:true,credentials:{keyId:'fixture-key',keySecret:'fixture-secret',sourceAccount:'5555555555',corporateId:'FIXTURE'}});
      const account=(number:string)=>({accountNumber:number,ifsc:'TEST0000001',accountHolder:'Synthetic Employee'});
      const worker=await db.employee.create({data:{tenantId:tenant.id,employeeCode:'TEST-1',firstName:'Synthetic',lastName:'Employee',email:'employee-'+i+'@example.test',joiningDate:new Date('2020-01-01'),personal:account('1234567890')}});
      const month='2024-01';
      const attendance=await db.attendancePeriodLock.create({data:{tenantId:tenant.id,month,status:'LOCKED'}});
      const run=await db.payrollRun.create({data:{tenantId:tenant.id,month,status:'REVIEW',attendanceLockId:attendance.id,totalGross:200000,totalNet:175000,items:{create:{employeeId:worker.id,employeeName:'Synthetic Employee',employeeCode:worker.employeeCode,gross:200000,net:175000,deductions:25000,components:[]}}}});
      const path='payroll/'+run.id+'/';
      await call(path+'finalize',200,'POST',{emailPayslips:false});
      const preview=await call(path+'payment-overview?mode=NEFT',200);
      assert.ok(preview.ready);
      assert.equal(preview.items[0].accountHint,'••••7890');
      assert.ok(!JSON.stringify(preview).includes('1234567890'));

      const approval={confirm:true,mode:'NEFT',expectedFingerprint:preview.directFingerprint};
      const missing=await call(path+'payout',409,'POST',{confirm:true,mode:'NEFT'});
      assert.match(missing.message,/Final Review/);
      await call(path+'payout',409,'POST',{...approval,expectedFingerprint:'invalid'});
      await call(path+'payout',400,'POST',{...approval,confirm:false});
      await call(path+'payout',409,'POST',{...approval,mode:'IMPS'});
      await db.employee.update({where:{id:worker.id},data:{personal:account('9876543210')}});
      await call(path+'payout',409,'POST',approval);
      assert.equal(requests.length,i);
      assert.equal(await db.payrollPayout.count({where:{runId:run.id}}),0);

      const refreshed=await call(path+'payment-overview?mode=NEFT',200);
      assert.equal(refreshed.items[0].accountHint,'••••3210');
      const freshApproval={...approval,expectedFingerprint:refreshed.directFingerprint};
      const accepted=await call(path+'payout',200,'POST',freshApproval);
      assert.equal(accepted.initiated,1);
      assert.equal(accepted.items[0].status,'processing');
      assert.deepEqual(requests[i],{url:provider==='RAZORPAYX'?'https://api.razorpay.com/v1/payouts':'https://bank-adapter.example.test/v1/payouts',amount:175000,account:'9876543210',reference:accepted.items[0].id});
      await call(path+'payout',409,'POST',freshApproval);
      assert.equal(requests.length,i+1);
      const audit=await db.auditLog.findFirstOrThrow({where:{tenantId:tenant.id,actorId:admin.id,entityId:run.id,action:'PAYROLL_PAYOUT_CLAIMED'}});
      assert.equal((audit.after as {approvalKind:string}).approvalKind,'FINAL_REVIEW');
    }
  }finally{
    if(app){app.io.close();await app.app.close();}
    await dbFixture.close();globalThis.fetch=originalFetch;
  }
});
