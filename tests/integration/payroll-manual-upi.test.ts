import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {embeddedDatabase} from '../helpers/database';
import {createApp} from '../../apps/api/src/app';
import {digest} from '../../packages/auth';
import {roleDefinitions} from '../../packages/permissions';

test('manual UPI records completed salary without a provider and rejects duplicate references across payroll runs',async()=>{
 for(const k of ['DATABASE_URL','RESEND_API_KEY','SMTP_HOST','PAYOUT_PROVIDER','PAYROLL_PAYOUTS_ENABLED','EMAIL_OUTBOX_ENABLED','PAYSLIP_EMAILS_ENABLED','BANK_PAYOUT_CONNECTORS_JSON'])delete process.env[k];
 process.env.APP_ORIGINS='http://127.0.0.1:3050';
 const fx=await embeddedDatabase(), db=fx.db;
 let server:Awaited<ReturnType<typeof createApp>>|undefined;
 const original=globalThis.fetch, outbound:string[]=[];
 globalThis.fetch=(i,o)=>{const url=new URL(i instanceof Request?i.url:String(i));if(url.hostname!=='127.0.0.1'){outbound.push(url.origin);return Promise.reject(Error('External network blocked'));}return original(i,o);};
 try{
  const tenant=await db.tenant.create({data:{name:'Local Synthetic Payroll',code:'LOCAL-DUMMY',timezone:'Asia/Kolkata',currency:'INR',status:'ACTIVE',plan:'ENTERPRISE'}});
  const other=await db.tenant.create({data:{name:'Synthetic Other',code:'LOCAL-OTHER',status:'ACTIVE',plan:'ENTERPRISE'}});
  const [ownerRole,employeeRole]=await Promise.all(['COMPANY_OWNER','EMPLOYEE'].map(code=>db.role.create({data:roleDefinitions.find(r=>r.code===code)!})));
  const people=await Promise.all(['One','Two'].map((lastName,i)=>db.employee.create({data:{tenantId:tenant.id,employeeCode:'DEMO-'+i,firstName:'Synthetic',lastName,email:'fixture-'+i+'@example.test',joiningDate:new Date('2020-01-01'),monthlySalary:1000000}})));
  async function session(tenantId:string, roleId:string, name:string, employeeId?:string){
   const csrf=randomUUID(),token=randomUUID();
   const user=await db.user.create({data:{tenantId,employeeId,roleId,name,email:name+'@example.test',active:true,passwordHash:'unused',mustChangePassword:false}});
   await db.session.create({data:{tenantId,userId:user.id,tokenHash:digest(token),csrf,expiresAt:new Date(Date.now()+86400000),ip:'127.0.0.1',userAgent:'Local Synthetic Test'}});
   return {token,user,headers:{Cookie:'tcw_hr_session_v2='+token,'X-CSRF-Token':csrf,'X-PeopleOS-Portal':'TENANT',Origin:'http://127.0.0.1:3050'}};
  }
  const owner=await session(tenant.id,ownerRole.id,'fixture-owner');
  const employee=await session(tenant.id,employeeRole.id,'fixture-employee',people[0].id);
  const outsider=await session(other.id,ownerRole.id,'fixture-outsider');
  const month='2024-11';
  const run=await db.payrollRun.create({data:{tenantId:tenant.id,month,status:'REVIEW',totalGross:2000000,totalDeductions:0,totalNet:2000000,items:{create:people.map(p=>({employeeId:p.id,employeeName:p.firstName+' '+p.lastName,employeeCode:p.employeeCode,gross:1000000,deductions:0,net:1000000,components:[]}))}}});
  await db.payrollRun.update({where:{id:run.id},data:{status:'LOCKED',lockedAt:new Date(),approvedBy:owner.user.id}});
  server=await createApp(db);await server.app.listen(0,'127.0.0.1');
  const api='http://127.0.0.1:'+server.app.getHttpServer().address().port;
  const base='/api/payroll/'+run.id;
  async function req(path:string,auth?:typeof owner,data?:any,status=200){
   const r=await fetch(api+path,{method:data?'POST':'GET',headers:{Origin:'http://127.0.0.1:3050',...auth?.headers,...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
   const result=await r.json(); assert.equal(r.status,status,JSON.stringify(result));return result;
  }
  const manual={employeeId:people[0].id,expectedNet:1000000,mode:'UPI',reference:'SYNTHETIC-UPI-REFERENCE-1',paidAt:'2024-11-30T12:00:00.000Z',note:'Synthetic UPI record, no actual payment',confirm:true};
  const initial=await req(base+'/payment-overview',owner);
  assert.equal(initial.ready,false);assert.equal(initial.items.length,2);assert.ok(initial.items.every((x:any)=>x.paymentStatus==='NOT_STARTED'));
  await req(base+'/manual-payment',undefined,manual,401);
  await req(base+'/manual-payment',employee,manual,403);
  await req(base+'/manual-payment',outsider,manual,404);
  await req(base+'/manual-payment',owner,{...manual,confirm:false},400);
  await req(base+'/manual-payment',owner,{...manual,reference:'  '},400);
  await req(base+'/manual-payment',owner,{...manual,expectedNet:999999},409);
  await req(base+'/manual-payment',owner,{...manual,paidAt:'2099-01-01T00:00:00.000Z'},400);
  await db.tenant.update({where:{id:tenant.id},data:{currency:'USD'}});
  const wrongRail=await req(base+'/manual-payment',owner,manual,400);
  assert.match(JSON.stringify(wrongRail),/INR payroll only/);
  const foreignChallan=await req(base+'/payment-challan',owner);
  assert.equal(foreignChallan.company.currency,'USD');assert.equal(foreignChallan.totals.net,2000000);
  await db.tenant.update({where:{id:tenant.id},data:{currency:'INR'}});
  assert.equal(await db.payrollPayout.count(),0);
  await req(base+'/manual-payment',owner,manual);
  await req(base+'/manual-payment',owner,manual,409);
  const state=await req(base+'/payment-overview',owner);
  assert.equal(state.items.find((x:any)=>x.employeeId===people[0].id).paymentStatus,'PAID');
  assert.equal(state.items.find((x:any)=>x.employeeId===people[1].id).paymentStatus,'NOT_STARTED');
  const paid=await db.payrollPayout.findFirstOrThrow({where:{runId:run.id}});
  assert.equal(paid.mode,'UPI');assert.equal(paid.provider,'MANUAL');assert.equal(paid.amount,1000000);assert.equal(paid.utr,manual.reference);
  const challan=await req(base+'/payment-challan',owner);
  assert.deepEqual([challan.totals.paid,challan.totals.pending],[1000000,1000000]);
  const duplicate=await req(base+'/manual-payment',owner,{...manual,mode:'BANK_TRANSFER',employeeId:people[1].id,reference:' '+manual.reference.toLowerCase()+' '},409);
  assert.match(JSON.stringify(duplicate),/already recorded in this company/);
  assert.equal(await db.payrollPayout.count({where:{utr:manual.reference}}),1);
  const later=await db.payrollRun.create({data:{tenantId:tenant.id,month:'2025-01',status:'REVIEW',totalGross:1000000,totalDeductions:0,totalNet:1000000,items:{create:[{employeeId:people[1].id,employeeName:'Synthetic Two',employeeCode:people[1].employeeCode,gross:1000000,deductions:0,net:1000000,components:[]}]}}});
  await db.payrollRun.update({where:{id:later.id},data:{status:'LOCKED',lockedAt:new Date(),approvedBy:owner.user.id}});
  const laterUrl='/api/payroll/'+later.id+'/manual-payment';
  await req(laterUrl,owner,{...manual,employeeId:people[1].id},409);
  const race={...manual,employeeId:people[1].id,reference:'DIFFERENT-SYNTHETIC-REF'};
  const results=await Promise.all([base+'/manual-payment',laterUrl].map(path=>fetch(api+path,{method:'POST',headers:{...owner.headers,'Content-Type':'application/json'},body:JSON.stringify(race)})));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal(await db.payrollPayout.count({where:{tenantId:tenant.id,utr:race.reference}}),1);
  const spare=await db.payrollRun.create({data:{tenantId:tenant.id,month:'2025-02',status:'REVIEW',totalGross:1000000,totalDeductions:0,totalNet:1000000,items:{create:[{employeeId:people[1].id,employeeName:'Synthetic Two',employeeCode:people[1].employeeCode,gross:1000000,deductions:0,net:1000000,components:[]}]}}});
  await db.payrollRun.update({where:{id:spare.id},data:{status:'LOCKED',lockedAt:new Date(),approvedBy:owner.user.id}});
  const cash=await req('/api/payroll/'+spare.id+'/manual-payment',owner,{...manual,mode:'CASH',employeeId:people[1].id});
  assert.equal(cash.utr,null);assert.equal(cash.mode,'CASH');
  console.log('UPI records one paid salary. Duplicate bank/UPI reference blocked across employees, months, and concurrent requests; cash receipt unaffected.');
  assert.equal(await db.outbox.count({where:{kind:'PAYSLIP_EMAIL'}}),0);
  assert.deepEqual(outbound,[]);
 } finally {
  if(server){server.io.close();await server.app.close();}
  globalThis.fetch=original;await fx.close();
 }
});
