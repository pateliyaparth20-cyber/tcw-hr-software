import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {embeddedDatabase} from '../helpers/database';
import {createApp} from '../../apps/api/src/app';
import {digest} from '../../packages/auth';
import {roleDefinitions} from '../../packages/permissions';

test('authenticated pre-check compares only last finalized month, flags issues without exposing bank data, and never changes payroll',async()=>{
 const fixture=await embeddedDatabase(),db=fixture.db;
 const {app,io}=await createApp(db);
 await app.listen(0,'127.0.0.1');
 try{
  const createRole=(code:string)=>db.role.create({data:roleDefinitions.find(r=>r.code===code)!});
  const [hr,employeeRole]=await Promise.all([createRole('HR_ADMIN'),createRole('EMPLOYEE')]);
  async function company(code:string){
   const t=await db.tenant.create({data:{name:code,code,currency:'INR',status:'ACTIVE',plan:'ENTERPRISE'}});
   const employee=await db.employee.create({data:{tenantId:t.id,employeeCode:code+'-101',firstName:'fixture',lastName:'Employee',email:code+'@example.test',joiningDate:new Date('2023-01-01'),personal:{accountNumber:'1234567890',ifsc:'BAD',accountHolder:'Private synthetic holder'}}});
   async function session(roleId:string,employeeId?:string){
    const user=await db.user.create({data:{tenantId:t.id,employeeId,roleId,name:code,email:randomUUID()+'@example.test',passwordHash:'unused',mustChangePassword:false}});
    const raw=randomUUID();
    await db.session.create({data:{tenantId:t.id,userId:user.id,tokenHash:digest(raw),csrf:'fixture',expiresAt:new Date(Date.now()+86400000),ip:'127.0.0.1',userAgent:'Fixture'}});
    return 'tcw_hr_session_v2='+raw;
   }
   const owner=await session(hr.id),worker=await session(employeeRole.id,employee.id);
   async function run(month:string,status:string,net:number,unpaidLeaveUnits:number,overtime:number){
    const r=await db.payrollRun.create({data:{tenantId:t.id,month,status:'REVIEW',items:{create:{employeeId:employee.id,employeeCode:employee.employeeCode,employeeName:'fixture Employee',net,gross:net+5000,deductions:5000,payableUnits:2200-unpaidLeaveUnits,unpaidLeaveUnits,overtimeMinutes:overtime?60:0,components:overtime?[{type:'EARNING',name:'Overtime',amount:overtime}]:[]}}}});
   return status==='LOCKED'?db.payrollRun.update({where:{id:r.id},data:{status,lockedAt:new Date()}}):r;
   }
   async function correction(date:string,status='PENDING'){
    return db.attendanceCorrectionRequest.create({data:{tenantId:t.id,employeeId:employee.id,attendanceId:randomUUID(),date:new Date(date),timezone:'Asia/Kolkata',punchTime:new Date(date+'T08:00:00Z'),punchType:'OUT',status,reason:'Private fixture reason'}});
   }
   return {employee,owner,worker,run,correction};
  }
  const a=await company('CHECK-A'),b=await company('CHECK-B');
  await a.run('2024-01','LOCKED',999999,0,0);
  await a.run('2024-02','LOCKED',4200000,0,0);
  const current=await a.run('2024-03','REVIEW',3880000,200,25000);
  await a.run('2024-05','REVIEW',0,0,0);
  await b.run('2024-03','REVIEW',10000,0,0);
  await a.correction('2024-03-01');await a.correction('2024-03-12','APPROVED');await a.correction('2024-04-01');await b.correction('2024-03-20');
  const request=(month:string,session?:string,method='GET')=>fetch('http://127.0.0.1:'+app.getHttpServer().address().port+'/api/payroll/pre-check?month='+month,{method,headers:{'X-PeopleOS-Portal':'TENANT',...(session?{Cookie:session}:{})}});
  assert.equal((await request('2024-03')).status,401);
  assert.equal((await request('2024-03',a.worker)).status,403);
  assert.equal((await request('2024-13',a.owner)).status,400);
  const resp=await request('2024-03',a.owner),data=await resp.json();
  assert.equal(resp.status,200,JSON.stringify(data));
  assert.equal(resp.headers.get('cache-control'),'no-store');
  assert.equal(data.pendingCorrections,1);
  assert.equal(data.bankIssues,1);
  assert.equal(data.netChanges,1);
  assert.equal(data.previousMonth,'2024-02');
  assert.equal(data.items.length,1);
  assert.equal(data.items[0].employeeId,a.employee.id);
  assert.deepEqual(data.items[0].delta,{net:-320000,gross:-320000,deductions:0,overtimePay:25000,overtimeMinutes:60,unpaidLeaveUnits:200,absentDays:0,payableUnits:-200});
  assert.doesNotMatch(JSON.stringify(data),/1234567890|Private synthetic holder|Private fixture reason|CHECK-B/);
  const unprepared=await (await request('2024-04',a.owner)).json();
  assert.equal(unprepared.prepared,false);
  assert.equal(unprepared.pendingCorrections,1);
  assert.equal(unprepared.items.length,0);
  const withoutPrior=await (await request('2024-05',a.owner)).json();
  assert.equal(withoutPrior.hasBaseline,false);
  assert.equal(withoutPrior.bankIssues,0); // No payout is due on a zero-net line.
  await a.run('2024-04','REVIEW',10000,0,0);
  assert.equal((await (await request('2024-05',a.owner)).json()).hasBaseline,false); // Do not compare against an unfinalized run.
  assert.equal(await db.payrollPayout.count(),0);
  assert.equal((await db.payrollRun.findUniqueOrThrow({where:{id:current.id}})).status,'REVIEW');
 }finally{io.close();await app.close();await fixture.close();}
});
