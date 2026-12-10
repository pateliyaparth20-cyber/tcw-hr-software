import test from 'node:test';
import assert from 'node:assert/strict';
import {countPayslipEmailReadiness,payslipEmailReadiness} from '../../apps/api/src/payslip-email-readiness';

const runId='00000000-0000-4000-8000-000000000001';
const ctx={tenantId:'tenant-A',ip:'fixture',session:{},user:{role:{scope:'TENANT',code:'PAYROLL_MANAGER',permissions:['payroll:APPROVE']}}};

test('counts only uniquely linked, verified employee emails and returns no recipient details',()=>{
  const items='abcdefgh'.split('').map(employeeId=>({employeeId}));
  const candidate=(employeeId:string,email:string,verifiedEmail:string|null=email)=>({employeeId,email,verifiedEmail});
  assert.deepEqual(countPayslipEmailReadiness(items,[
    candidate('a','a@example.test',' A@example.test '),
    candidate('b','b@example.test','old@example.test'),
    candidate('d','d@example.test'),candidate('d','d2@example.test'),
    candidate('e','shared@example.test'),candidate('f','SHARED@example.test'),
    candidate('g','invalid'),
    candidate('h','h@example.test',null),
    candidate('outside','a@example.test'),
  ]),{total:8,ready:1,missingVerifiedEmail:3,noActiveEmployeeAccount:1,ambiguousEmployeeAccounts:3});
});

test('uses an authorized tenant snapshot without sending or queueing any email',async()=>{
  const tx={
    payrollRun:{findFirst:async (q:any)=>{assert.deepEqual(q.where,{id:runId,tenantId:'tenant-A'});return {id:runId,month:'2026-11',status:'LOCKED',lockedAt:new Date()};}},
    payrollItem:{findMany:async (q:any)=>{assert.deepEqual(q.where,{tenantId:'tenant-A',runId});return [{employeeId:'employee-A'}];}},
    user:{findMany:async (q:any)=>{assert.deepEqual(q.where,{tenantId:'tenant-A',active:true,employeeId:{in:['employee-A']},role:{code:'EMPLOYEE',scope:'TENANT'}});return [{employeeId:'employee-A',email:'demo@example.test',verifiedEmail:'demo@example.test'}];}},
  };
  const db={$transaction:async(fn:any,options:any)=>{assert.equal(options.isolationLevel,'RepeatableRead');return fn(tx);}} as any;
  const result=await payslipEmailReadiness(db,ctx,runId);
  assert.deepEqual(result,{runId,month:'2026-11',locked:true,deliveryEnabled:false,total:1,ready:1,missingVerifiedEmail:0,noActiveEmployeeAccount:0,ambiguousEmployeeAccounts:0});
});

test('rejects employee approver claims and proxy sessions before reading payroll',async()=>{
  const neverRead={} as any;
  await assert.rejects(payslipEmailReadiness(neverRead,{...ctx,user:{role:{...ctx.user.role,code:'EMPLOYEE'}}},runId),/Direct payroll approver/);
  await assert.rejects(payslipEmailReadiness(neverRead,{...ctx,session:{proxyParentSessionId:'fixture'}},runId),/Direct payroll approver/);
  await assert.rejects(payslipEmailReadiness(neverRead,{...ctx,user:{role:{...ctx.user.role,permissions:['payroll:VIEW']}}},runId),/permission/);
});
