import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {embeddedDatabase} from '../helpers/database';
import {createApp} from '../../apps/api/src/app';
import {digest} from '../../packages/auth';
import {roleDefinitions} from '../../packages/permissions';

test('verified direct payroll admin can preview and submit only a sample to their own inbox without changing payroll',async()=>{
 Object.assign(process.env,{APP_ORIGINS:'http://127.0.0.1:3050',EMAIL_OUTBOX_ENABLED:'false',RESEND_API_KEY:'synthetic-key'});
 delete process.env.PAYSLIP_EMAILS_ENABLED;
 const providerRequests:{body:any;key:string}[]=[];
 let mode:'accepted'|'rejected'|'timeout'='accepted';
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async(input,init)=>{
  const url=new URL(input instanceof Request?input.url:String(input));
  if(url.hostname==='127.0.0.1')return originalFetch(input,init);
  assert.equal(url.href,'https://api.resend.com/emails');
  assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer synthetic-key');
  providerRequests.push({body:JSON.parse(String(init?.body)),key:new Headers(init?.headers).get('Idempotency-Key')!});
  if(mode==='timeout')throw new Error('synthetic ambiguous response');
  if(mode==='rejected')return Response.json({detail:'private provider diagnostic'},{status:403});
  return Response.json({id:randomUUID()});
 };
 const f=await embeddedDatabase(),db=f.db;
 let server:Awaited<ReturnType<typeof createApp>>|undefined;
 try{
  const roles=Object.fromEntries(await Promise.all(['HR_ADMIN','EMPLOYEE','PAYROLL_MANAGER','SUPER_ADMIN'].map(async code=>[code,await db.role.create({data:roleDefinitions.find(r=>r.code===code)!})] as const)));
  const tenantA=await db.tenant.create({data:{name:'First Test Tenant',code:'test-a',status:'ACTIVE',plan:'ENTERPRISE'}});
  const tenantB=await db.tenant.create({data:{name:'Second Test Tenant',code:'test-b',status:'ACTIVE',plan:'ENTERPRISE'}});
  const tenantC=await db.tenant.create({data:{name:'Third Test Tenant',code:'test-c',status:'ACTIVE',plan:'ENTERPRISE'}});
  async function makeUser(code:string,roleCode:string,verified=true,tenantId:string|null=tenantA.id){
   const email=code+'@example.test',csrf=randomUUID(),raw=randomUUID();
   const user=await db.user.create({data:{tenantId,roleId:roles[roleCode]!.id,name:code,email,verifiedEmail:verified?email:null,passwordHash:'unused',active:true,mustChangePassword:false}});
   const session=await db.session.create({data:{tenantId,userId:user.id,tokenHash:digest(raw),csrf,expiresAt:new Date(Date.now()+86400000),ip:'127.0.0.1',userAgent:'Fixture'}});
   const headers={Cookie:(tenantId?'tcw_hr_session_v2=':'tcw_admin_session_v2=')+raw,'X-CSRF-Token':csrf,'X-PeopleOS-Portal':tenantId?'TENANT':'PLATFORM',Origin:'http://127.0.0.1:3050','Content-Type':'application/json'};
   return {user,session,headers,email};
  }
  const owner=await makeUser('verified-admin','HR_ADMIN');
  const other=await makeUser('second-admin','HR_ADMIN',true,tenantB.id);
  const peer=await makeUser('peer-admin','HR_ADMIN');
  const unverified=await makeUser('unverified-admin','HR_ADMIN',false);
  const stale=await makeUser('stale-verification','HR_ADMIN');
  await db.user.update({where:{id:stale.user.id},data:{email:'replacement@example.test'}});
  const employee=await makeUser('employee','EMPLOYEE');
  const manager=await makeUser('manager','PAYROLL_MANAGER');
  const platform=await makeUser('platform','SUPER_ADMIN',true,null);
  const raw=randomUUID(),csrf=randomUUID();
  await db.session.create({data:{tenantId:tenantA.id,userId:platform.user.id,proxyParentSessionId:platform.session.id,tokenHash:digest(raw),csrf,expiresAt:new Date(Date.now()+86400000),ip:'127.0.0.1',userAgent:'Fixture'}});
  const proxy={...owner.headers,Cookie:'tcw_hr_session_v2='+raw,'X-CSRF-Token':csrf};
  server=await createApp(db);await server.app.listen(0,'127.0.0.1');
  const url='http://127.0.0.1:'+server.app.getHttpServer().address().port+'/api/payroll/payslip-test-email';
  const call=async(headers:Record<string,string>,expected:number,data?:unknown)=>{
   const r=await fetch(url,{headers,...(data?{method:'POST',body:JSON.stringify(data)}:{})});
   const json=await r.json();assert.equal(r.status,expected,JSON.stringify(json));
   return json;
  };
  const payload={confirm:true,expectedEmail:owner.email,requestId:randomUUID()};
  await call({},401);
  await call({...owner.headers,'X-CSRF-Token':'bad'},403,payload);
  for(const h of [employee.headers,manager.headers,platform.headers,proxy])await call(h,403,payload);
  const preview=await call(owner.headers,200);
  assert.equal(preview.recipient,owner.email);
  assert.equal(preview.serviceReady,true);
  assert.match(preview.preview.text,/No payslip was generated/);
  assert.equal(preview.lastAttempt,null);
  assert.equal((await call(unverified.headers,200)).recipient,null);
  assert.equal((await call(stale.headers,200)).recipient,null);
  await call(unverified.headers,403,{...payload,expectedEmail:unverified.email});
  await call(stale.headers,403,{...payload,expectedEmail:'replacement@example.test'});
  await call(owner.headers,400,{...payload,to:other.email});
  await call(owner.headers,409,{...payload,expectedEmail:other.email});
  process.env.PAYSLIP_EMAILS_ENABLED='false';
  await call(owner.headers,503,payload);
  delete process.env.PAYSLIP_EMAILS_ENABLED;
  assert.equal(providerRequests.length,0);

  const accepted=await call(owner.headers,200,payload);
  assert.equal(accepted.status,'accepted');
  assert.deepEqual(await call(owner.headers,200,payload),accepted);
  assert.deepEqual((await call(owner.headers,200)).lastAttempt,accepted);
  assert.equal((await call(peer.headers,200)).lastAttempt,null);
  await call(peer.headers,429,{...payload,requestId:randomUUID(),expectedEmail:peer.email});
  assert.equal(providerRequests.length,1);
  const sent=providerRequests[0]!;
  assert.deepEqual(sent.body.to,[owner.email]);
  assert.equal(sent.body.subject,preview.preview.subject);
  assert.equal(sent.body.text,preview.preview.text);
  assert.doesNotMatch(sent.body.text,/₹|INR/);
  assert.deepEqual(Object.keys(sent.body).sort(),['from','html','subject','text','to']);
  assert.match(sent.key,/^tcw-payslip-test\/[0-9a-f]{64}$/);
  assert.equal((await call(other.headers,200)).retryAfter,null);

  mode='timeout';
  const ambiguous={...payload,expectedEmail:other.email};
  assert.equal((await call(other.headers,200,ambiguous)).status,'unconfirmed');
  assert.equal((await call(other.headers,200,ambiguous)).status,'unconfirmed');
  assert.equal(providerRequests.length,2);
  assert.deepEqual(providerRequests[1]!.body.to,[other.email]);
  assert.notEqual(providerRequests[1]!.key,sent.key);

  const rejectedAdmin=await makeUser('third-admin','HR_ADMIN',true,tenantC.id);
  mode='rejected';
  assert.equal((await call(rejectedAdmin.headers,200,{...payload,requestId:randomUUID(),expectedEmail:rejectedAdmin.email})).status,'rejected');
  const logs=await db.auditLog.findMany({where:{action:{in:['PAYSLIP_TEST_EMAIL','PAYSLIP_TEST_EMAIL_RESULT']}}});
  assert.equal(logs.length,6);
  assert.doesNotMatch(JSON.stringify(logs),/@example.test|private provider diagnostic/);
  assert.equal(await db.tenant.count({where:{payslipEmailEnabled:true}}),0);
  assert.equal(await db.payrollRun.count(),0);
  assert.equal(await db.outbox.count(),0);
  assert.equal(await db.payrollPayout.count(),0);
 }finally{if(server){server.io.close();await server.app.close();}await f.close();globalThis.fetch=originalFetch;}
});
