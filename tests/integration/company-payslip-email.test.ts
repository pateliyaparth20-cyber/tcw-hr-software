import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {embeddedDatabase} from '../helpers/database';
import {createApp} from '../../apps/api/src/app';
import {deliverFinalizedPayslipEmail} from '../../apps/api/src/payslip-email-delivery';
import {startPayslipEmailOutbox} from '../../apps/api/src/payslip-email-outbox';
import {digest} from '../../packages/auth';
import {roleDefinitions} from '../../packages/permissions';

test('company gating isolates opt-in, blocks stale and legacy jobs, and drains independently of ordinary email',async()=>{
 for(const key of ['DATABASE_URL','SMTP_HOST','PAYOUT_PROVIDER','PAYROLL_PAYOUTS_ENABLED','BANK_PAYOUT_CONNECTORS_JSON'])delete process.env[key];
 Object.assign(process.env,{APP_ORIGINS:'http://127.0.0.1:3050',EMAIL_OUTBOX_ENABLED:'false',RESEND_API_KEY:'local-fixture-not-an-actual-key',PAYSLIP_EMAILS_ENABLED:'false'});
 const original=globalThis.fetch, outbound:{to:string[];subject:string;key:string}[]=[];
 globalThis.fetch=async (input,init)=>{
  const url=new URL(input instanceof Request?input.url:String(input));
  if(url.hostname==='127.0.0.1')return original(input,init);
  if(url.href!=='https://api.resend.com/emails')throw Error('External network blocked');
  const shape=JSON.parse(String(init?.body));outbound.push({to:shape.to,subject:shape.subject,key:new Headers(init?.headers).get('Idempotency-Key')??''});
  return Response.json({id:'synthetic-provider-receipt'});
 };
 const f=await embeddedDatabase(),db=f.db;let server:Awaited<ReturnType<typeof createApp>>|undefined,stop:undefined|(()=>Promise<void>);
 try{
  const [hr,employee,manager]=await Promise.all(['HR_ADMIN','EMPLOYEE','PAYROLL_MANAGER'].map(code=>db.role.create({data:roleDefinitions.find(r=>r.code===code)!})));
  async function company(code:string){
   const t=await db.tenant.create({data:{name:code,code,status:'ACTIVE',plan:'ENTERPRISE'}});
   const p=await db.employee.create({data:{tenantId:t.id,employeeCode:'DEMO-1',firstName:'Synthetic',lastName:code,joiningDate:new Date('2020-01-01'),email:code+'-employee@example.test'}});
   async function session(roleId:string,kind:string,employeeId?:string){
    const email=code+'-'+kind+'@example.test',csrf=randomUUID(),raw=randomUUID();
    const u=await db.user.create({data:{tenantId:t.id,roleId,employeeId,name:kind,email,verifiedEmail:email,passwordHash:'unused',active:true,mustChangePassword:false}});
    await db.session.create({data:{tenantId:t.id,userId:u.id,tokenHash:digest(raw),csrf,expiresAt:new Date(Date.now()+86400000),ip:'127.0.0.1',userAgent:'Local fixture'}});
    return {Cookie:'tcw_hr_session_v2='+raw,'X-CSRF-Token':csrf,'X-PeopleOS-Portal':'TENANT',Origin:'http://127.0.0.1:3050','Content-Type':'application/json'};
   }
   async function prepareFixture(month:string){
    await db.attendancePeriodLock.create({data:{tenantId:t.id,month,status:'LOCKED'}});
    return db.payrollRun.create({data:{tenantId:t.id,month,status:'REVIEW',items:{create:{employeeId:p.id,employeeName:code,employeeCode:p.employeeCode,net:1000000,gross:1000000,deductions:0,components:[]}}}});
   }
   return {t,prepareFixture,owner:await session(hr.id,'hr'),employee:await session(employee.id,'employee',p.id),manager:await session(manager.id,'manager')};
  }
  const a=await company('company-a'),b=await company('company-b');
  const prior=await a.prepareFixture('2024-10'),stale=await a.prepareFixture('2024-11'),eligible=await a.prepareFixture('2024-12'),br=await b.prepareFixture('2024-12');
  server=await createApp(db);await server.app.listen(0,'127.0.0.1');const base='http://127.0.0.1:'+server.app.getHttpServer().address().port+'/api/payroll/';
  const call=async(path:string,headers:any,method='GET',data?:any,status=200)=>{
   const r=await fetch(base+path,{headers,method,...(data?{body:JSON.stringify(data)}:{})});
   const value=await r.json();assert.equal(r.status,status,JSON.stringify(value));assert.match(r.headers.get('cache-control')??'',/no-store/);
   return value;
  };
  const settings='payslip-email-settings';
  const set=(enabled:boolean,revision:string|null,status=200,headers:any=a.owner)=>call(settings,headers,'PATCH',{enabled,confirm:true,expectedRevision:revision},status);
  const finalize=(id:string,headers:any,emailPayslips:boolean,status=200)=>call(id+'/finalize',headers,'POST',{emailPayslips},status);
  assert.deepEqual(await call(settings,a.owner),{enabled:false,revision:null,serviceReady:false});
  await call(settings,a.employee,'GET',undefined,403);await set(true,null,403,a.manager);
  await set(true,null,503);
  await finalize(br.id,b.owner,true,503);
  assert.equal((await db.payrollRun.findUniqueOrThrow({where:{id:br.id}})).status,'REVIEW');
  await finalize(prior.id,a.owner,false);
  delete process.env.PAYSLIP_EMAILS_ENABLED;
  assert.equal((await call(settings,a.owner)).serviceReady,true);
  const first=await set(true,null);
  assert.equal((await call(settings,b.owner)).enabled,false);
  assert.equal((await call(br.id+'/payslip-email-readiness',b.owner)).deliveryEnabled,false);
  assert.equal((await call(stale.id+'/payslip-email-readiness',a.owner)).deliveryEnabled,true);
  assert.equal((await finalize(prior.id,a.owner,true)).payslipEmailsQueued,0);
  assert.equal((await finalize(stale.id,a.owner,true)).payslipEmailsQueued,1);
  const old=await db.outbox.findFirstOrThrow({where:{kind:'PAYSLIP_EMAIL'}});
  const off=await set(false,first.revision);
  await deliverFinalizedPayslipEmail(db,old.id);
  await set(true,first.revision,409);
  const on=await set(true,off.revision);
  assert.notEqual(on.revision,first.revision);
  await deliverFinalizedPayslipEmail(db,old.id);
  assert.equal(outbound.length,0);
  assert.equal((await db.outbox.findUniqueOrThrow({where:{id:old.id}})).sentAt,null);
  const {companyRevision,...legacyPayload}=old.payload as any;
  await db.outbox.create({data:{tenantId:a.t.id,kind:'PAYSLIP_EMAIL',payload:legacyPayload}});
  const ordinary=await db.outbox.create({data:{tenantId:a.t.id,kind:'EMAIL',payload:{to:'must-not-send@example.test',subject:'Must not send'}}});
  assert.equal((await finalize(eligible.id,a.owner,true)).payslipEmailsQueued,1);
  assert.equal((await finalize(eligible.id,a.owner,true)).payslipEmailsQueued,0);
  stop=startPayslipEmailOutbox(db);
  for(let i=0;i<120&&outbound.length===0;i++)await delay(20);
  await stop();stop=undefined;
  assert.equal(outbound.length,1);
  assert.deepEqual(outbound[0].to,['company-a-employee@example.test']);
  assert.equal(outbound[0].subject,'Your payslip is ready');assert.match(outbound[0].key,/^tcw-outbox\//);
  assert.equal(await db.outbox.count({where:{kind:'PAYSLIP_EMAIL',sentAt:{not:null}}}),1);
  assert.equal((await db.outbox.findUniqueOrThrow({where:{id:ordinary.id}})).sentAt,null);
  assert.equal(await db.payrollPayout.count(),0);
 }finally{if(stop)await stop();if(server){server.io.close();await server.app.close();}await f.close();globalThis.fetch=original;}
});
