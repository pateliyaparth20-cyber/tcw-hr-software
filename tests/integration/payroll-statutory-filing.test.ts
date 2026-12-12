import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {embeddedDatabase} from '../helpers/database';
import {createApp} from '../../apps/api/src/app';
import {digest} from '../../packages/auth';
import {roleDefinitions} from '../../packages/permissions';
import {statutoryReviewRows} from '../../apps/api/src/payroll-statutory-filing';

const month='2025-03',lockedAt=new Date('2025-04-01T00:00:00.000Z');
const rule={type:'SETTINGS_SNAPSHOT',name:'Payroll rules',settingsId:'synthetic-rule'};
const epf={type:'DEDUCTION',name:'Provident Fund',amount:180000};
const eps={type:'EMPLOYER',name:'Employer EPS',amount:125000};
test('workbook rows preserve saved values, omit ambiguous or unversioned lines and never guess absent amounts',()=>{
 const rows=statutoryReviewRows([
  {employeeCode:'1',employeeName:'One',components:[rule,epf,eps]},
  {employeeCode:'2',employeeName:'Two',components:[rule,epf,epf,{...eps,amount:0}]},
  {employeeCode:'3',employeeName:'Three',components:[epf,eps]},
 ],'pf',month,lockedAt).rows;
 assert.deepEqual(rows.map(r=>[Reflect.get(r,'Employee EPF (Minor Units)'),Reflect.get(r,'Employer EPS (Minor Units)')]),[[180000,125000],[null,0],[null,null]]);
 assert.match(rows[1]['Review Note'],/duplicate/);
 assert.match(rows[2]['Review Note'],/snapshot/);
 assert.equal(Object.hasOwn(rows[0],'Salary TDS (Minor Units)'),false);
});

test('HTTP tracker and XLSX stay scoped, append revisions, and do not submit or pay',async()=>{
 process.env.APP_ORIGINS='http://127.0.0.1:3047';
 const fx=await embeddedDatabase(),db=fx.db;
 let server:Awaited<ReturnType<typeof createApp>>|undefined;
 const fetchOriginal=globalThis.fetch,outbound:string[]=[];
 globalThis.fetch=(input,options)=>{
  const u=new URL(input instanceof Request?input.url:String(input));
  if(u.hostname!=='127.0.0.1'){outbound.push(u.host);return Promise.reject(new Error('No real network'));}
  return fetchOriginal(input,options);
 };
 try{
  const company=await db.tenant.create({data:{name:'Synthetic Payroll',code:'FIXTURE-STATUTORY',status:'ACTIVE',plan:'ENTERPRISE'}});
  const other=await db.tenant.create({data:{name:'Other Payroll',code:'FIXTURE-OTHER',status:'ACTIVE',plan:'ENTERPRISE'}});
  const [ownerRole,employeeRole]=await Promise.all(['COMPANY_OWNER','EMPLOYEE'].map(code=>db.role.create({data:roleDefinitions.find(r=>r.code===code)!})));
  const viewerRole=await db.role.create({data:{code:'SYNTHETIC_VIEWER',name:'View only',scope:'TENANT',permissions:['payroll:VIEW']}});
  const person=await db.employee.create({data:{tenantId:company.id,employeeCode:'=SYNTHETIC-001',firstName:'Fake',lastName:'Employee',email:'fixture@example.test',joiningDate:new Date('2020-01-01'),personal:{uan:'123456789012',pan:'ABCDE1234Z'}}});
  async function login(tenantId:string,roleId:string,name:string,employeeId?:string){
   const csrf=randomUUID(),token=randomUUID();
   const user=await db.user.create({data:{tenantId,employeeId,roleId,name,email:name+'@example.test',active:true,passwordHash:'unused',mustChangePassword:false}});
   await db.session.create({data:{tenantId,userId:user.id,tokenHash:digest(token),csrf,expiresAt:new Date(Date.now()+86400000),ip:'127.0.0.1',userAgent:'Synthetic Test'}});
   return {id:user.id,headers:{Cookie:'tcw_hr_session_v2='+token,'X-CSRF-Token':csrf,'X-PeopleOS-Portal':'TENANT'}};
  }
  const [owner,outsider,employee,viewer]=await Promise.all([
   login(company.id,ownerRole.id,'owner'),login(other.id,ownerRole.id,'other-owner'),login(company.id,employeeRole.id,'employee',person.id),login(company.id,viewerRole.id,'viewer')
  ]);
  const run=await db.payrollRun.create({data:{tenantId:company.id,month,status:'REVIEW',items:{create:[{employeeId:person.id,employeeName:'Fake Employee',employeeCode:person.employeeCode,gross:1000000,deductions:180000,net:820000,components:[epf,eps,rule]}]}}});
  await db.payrollRun.update({where:{id:run.id},data:{status:'LOCKED',lockedAt,approvedBy:owner.id}});
  server=await createApp(db);await server.app.listen(0,'127.0.0.1');
  const base='http://127.0.0.1:'+server.app.getHttpServer().address().port+'/api/payroll/'+run.id;
  const make=(path:string,auth?:typeof owner,body?:any)=>fetch(base+path,{method:body?'POST':'GET',headers:{Origin:'http://127.0.0.1:3047',...auth?.headers,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  async function request(path:string,auth?:typeof owner,body?:any,status=200){
   const result=await make(path,auth,body);
   const json=await result.json();
   assert.equal(result.status,status,JSON.stringify(json));
   return json;
  }
  const route='/statutory-filing',exportPath='/statutory-review-export?authority=pf';
  const input={authority:'pf',scopeLabel:'Main Establishment',filingReference:'ECR-SYNTHETIC-1',paymentReference:'',expectedVersion:null,expectedFinalizedAt:lockedAt.toISOString(),confirm:true};
  await request(route,undefined,undefined,401);
  await request(route,employee,undefined,403);
  await request(route,outsider,undefined,404);
  await request(route,outsider,input,404);
  await request(route,viewer,input,403);
  await request(exportPath,viewer,undefined,403);
  await request(exportPath,outsider,undefined,404);
  await request(route,owner,{...input,confirm:false},400);
  assert.deepEqual((await request(route,owner)).entries,[]);
  const event=await request(route,owner,input);
  assert.equal(event.revision,1);
  await request(route,owner,input,409);
  const amended={...input,scopeLabel:'main establishment',paymentReference:'RECEIPT-SYNTHETIC-1',expectedVersion:event.id};
  const race=await Promise.all([make(route,owner,amended),make(route,owner,{...amended,paymentReference:'RECEIPT-SYNTHETIC-2'})]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const tracker=await request(route,viewer);
  assert.equal(tracker.entries.length,1);
  assert.equal(tracker.entries[0].revision,2);
  assert.equal(tracker.history.length,2);
  assert.equal(tracker.history[1].paymentReference,null);
  const audits=await db.auditLog.findMany({where:{action:'PAYROLL_STATUTORY_TRACKER_UPDATED'}});
  assert.equal(audits.length,2);
  assert.ok(audits.every(a=>a.tenantId===company.id&&a.actorId===owner.id&&!JSON.stringify(a.after).includes('SYNTHETIC')));
  const result=await make(exportPath,owner);
  assert.equal(result.status,200);
  assert.match(result.headers.get('content-disposition')??'',/statutory-review-only-pf-2025-03.xlsx/);
  assert.equal(result.headers.get('cache-control'),'private, no-store');
  const xlsx=Buffer.from(await result.arrayBuffer()).toString();
  assert.match(xlsx,/Not A Government Upload/);
  assert.match(xlsx,/<v>180000<\/v>/);
  assert.match(xlsx,/t="inlineStr"[^>]*><is><t[^>]*>=SYNTHETIC-001<\/t>/);
  assert.doesNotMatch(xlsx,/ABCDE1234Z|123456789012|<f>/);
  await request('/reopen',owner,{});
  await request(route,owner,undefined,409);
  await request(exportPath,owner,undefined,409);
  const lockedAgain=new Date('2025-04-04T00:00:00.000Z');
  await db.payrollRun.update({where:{id:run.id},data:{status:'LOCKED',lockedAt:lockedAgain}});
  assert.equal((await request(route,owner)).entries[0].priorFinalization,true);
  await request(route,owner,{...amended,expectedVersion:tracker.entries[0].id},409);
  assert.equal(await db.payrollPayout.count(),0);
  assert.deepEqual(outbound,[]);
  const purgeTenant=await db.tenant.create({data:{name:'Purge Fixture',code:'PURGE-FIXTURE',status:'ACTIVE',plan:'ENTERPRISE'}});
  await db.payrollStatutoryFilingEvent.create({data:{tenantId:purgeTenant.id,runId:randomUUID(),month,finalizedAt:lockedAt,authority:'pf',scopeKey:'fixture',scopeLabel:'Fixture',revision:1,recordedBy:owner.id}});
  await db.tenant.delete({where:{id:purgeTenant.id}});
  assert.equal(await db.payrollStatutoryFilingEvent.count({where:{tenantId:purgeTenant.id}}),0);
  assert.equal(await db.payrollStatutoryFilingEvent.count({where:{tenantId:company.id}}),2);
 } finally {
  if(server){server.io.close();await server.app.close();}
  globalThis.fetch=fetchOriginal;await fx.close();
 }
});
