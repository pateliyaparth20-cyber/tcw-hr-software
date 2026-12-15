import test from 'node:test';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {setTimeout as wait} from 'node:timers/promises';
import type {Database} from '../../packages/database';
import type {Request,Response} from 'express';
import {Api} from '../../apps/api/src/app';
import {digest} from '../../packages/auth';
import {seed} from '../../prisma/seed';
import {embeddedDatabase} from '../helpers/database';
import {syncCompanyAccess,syncCompanyAccessForSignIn} from '../../apps/api/src/billing';
import {renewalInvoicePrefix} from '../../apps/api/src/subscription-renewal';

const instant=new Date('2035-01-03T20:00:00Z');
const later=new Date('2035-02-04T02:00:00Z');
const dates={
  utcToday:new Date('2035-01-03T00:00:00Z'), past:new Date('2034-12-15T00:00:00Z'),
  expiry:new Date('2035-01-02T20:00:00Z'),
};

test('healthy sign-in billing work uses read-only queries and fewer round trips',async t=>{
  const {db,close}=await embeddedDatabase();
  try{
    const oldSetting=process.env.AUTO_SUSPEND_OVERDUE;
    process.env.AUTO_SUSPEND_OVERDUE='true';
    try{
      const tenant=await db.tenant.create({data:{code:'HEALTHY-PERF-QA',name:'Synthetic',plan:'STARTER',status:'ACTIVE',expiresAt:later}});
      let queries:string[]=[];
      const instrumented=db.$extends({query:{$allModels:{$allOperations:async({model,operation,args,query})=>{
        queries.push(model+'.'+operation);
        await wait(25); // Simulated database latency, not a Render timing claim.
        return query(args);
      }}}}) as unknown as Database;
      const baseline=async()=>{
        await syncCompanyAccess(instrumented,tenant.id,instant);
        return instrumented.tenant.findUnique({where:{id:tenant.id}});
      };
      const optimized=()=>syncCompanyAccessForSignIn(instrumented,tenant.id,instant);
      await baseline();await optimized(); // Exclude first-query initialization.
      async function measure(fn:()=>Promise<unknown>){
        const elapsed:number[]=[];let callList:string[]=[];
        for(let i=0;i<5;i++){
          queries=[];const start=performance.now();
          const result=await fn();assert.deepEqual(result,tenant);
          elapsed.push(performance.now()-start);callList=queries;
        }
        return {calls:callList,p50:Math.round(elapsed.sort((a,b)=>a-b)[2])};
      }
      const a=await measure(baseline),b=await measure(optimized);
      assert.equal(a.calls.length,8);
      assert.deepEqual(new Set(b.calls),new Set(['Tenant.findUnique','Invoice.findFirst']));
      assert.equal(b.calls.length,2);
      assert.equal(a.calls.filter(q=>q==='Invoice.updateMany').length,2);
      t.diagnostic(`Healthy sign-in billing segment: ${a.calls.length}→${b.calls.length} ORM calls, median ${a.p50}→${b.p50} ms on embedded PostgreSQL with an injected 25 ms per query (5 runs each, warm).`);
    }finally{if(oldSetting===undefined)delete process.env.AUTO_SUSPEND_OVERDUE;else process.env.AUTO_SUSPEND_OVERDUE=oldSetting;}
  }finally{await close();}
});

test('sign-in preflight reaches the authoritative billing transitions when needed',async()=>{
  const {db,close}=await embeddedDatabase();
  const prior={toggle:process.env.AUTO_SUSPEND_OVERDUE,grace:process.env.OVERDUE_GRACE_DAYS};
  process.env.AUTO_SUSPEND_OVERDUE='true';process.env.OVERDUE_GRACE_DAYS='3';
  try{
    await db.plan.create({data:{name:'STARTER',monthlyPrice:249900,employeeLimit:25,deviceLimit:1,features:[]}});
    const company=(code:string,data:Parameters<typeof db.tenant.create>[0]['data'])=>db.tenant.create({data:{...data,code}});
    const active={name:'Synthetic',plan:'STARTER',status:'ACTIVE',expiresAt:later};
    const addInvoice=(tenantId:string,number:string,status:string,dueDate:Date)=>db.invoice.create({data:{tenantId,number,status,dueDate,amount:500,tax:0,total:500}});
    async function checkDual(tag:string,data:typeof active&{profile?:{billingManualActive?:boolean;suspensionReason?:string;billingPreviousStatus?:string}},invoices:Array<{stem:string;status:string;dueDate:Date}>=[]){
      const a=await company(tag+'-A',{code:'unused',...data}),b=await company(tag+'-B',{code:'unused',...data});
      for(const invoice of invoices){
        await addInvoice(a.id,invoice.stem+tag+'A',invoice.status,invoice.dueDate);
        await addInvoice(b.id,invoice.stem+tag+'B',invoice.status,invoice.dueDate);
      }
      await syncCompanyAccess(db,a.id,instant);
      const after=await syncCompanyAccessForSignIn(db,b.id,instant);
      const baselined=await db.tenant.findUniqueOrThrow({where:{id:a.id}});
      assert.equal(after?.status,baselined.status,tag);
      assert.deepEqual(after?.profile,baselined.profile,tag);
      assert.deepEqual(after?.expiresAt,baselined.expiresAt,tag);
      const list=(tenantId:string)=>db.invoice.findMany({where:{tenantId},select:{status:true,total:true,dueDate:true},orderBy:{dueDate:'asc'}});
      assert.deepEqual(await list(b.id),await list(a.id),tag);
      const actions=(tenantId:string)=>db.auditLog.findMany({where:{tenantId},select:{action:true,after:true},orderBy:{createdAt:'asc'}});
      assert.deepEqual(await actions(a.id),await actions(b.id),tag);
      return {tenant:after!,invoices:await list(b.id)};
    }
    assert.equal((await checkDual('TRIAL-EXPIRES',{...active,status:'TRIAL',expiresAt:dates.expiry})).tenant.status,'EXPIRED');
    assert.equal((await checkDual('ISSUED-SUSPEND',active,[{stem:'MANUAL-',status:'ISSUED',dueDate:dates.past}])).tenant.status,'SUSPENDED');
    assert.equal((await checkDual('OVERDUE-SUSPEND',active,[{stem:'MANUAL-',status:'OVERDUE',dueDate:dates.past}])).tenant.status,'SUSPENDED');
    const boundary=await checkDual('INDIA-DATE',active,[{stem:renewalInvoicePrefix,status:'ISSUED',dueDate:dates.utcToday}]);
    assert.equal(boundary.invoices[0].status,'OVERDUE');
    assert.equal(boundary.tenant.status,'ACTIVE');
    const recovered=await checkDual('REACTIVATE',{...active,status:'SUSPENDED',profile:{suspensionReason:'BILLING',billingPreviousStatus:'ACTIVE'}});
    assert.equal(recovered.tenant.status,'ACTIVE');
    assert.deepEqual(recovered.tenant.profile,{});
    const manual=await checkDual('MANUAL-CLEANUP',{...active,profile:{billingManualActive:true}});
    assert.deepEqual(manual.tenant.profile,{});
    process.env.AUTO_SUSPEND_OVERDUE='false';
    const noSuspend=await checkDual('SUSPEND-DISABLED',active,[{stem:'MANUAL-',status:'ISSUED',dueDate:dates.past}]);
    assert.equal(noSuspend.tenant.status,'ACTIVE');
    assert.equal(noSuspend.invoices[0].status,'OVERDUE');
  }finally{
    if(prior.toggle===undefined)delete process.env.AUTO_SUSPEND_OVERDUE;else process.env.AUTO_SUSPEND_OVERDUE=prior.toggle;
    if(prior.grace===undefined)delete process.env.OVERDUE_GRACE_DAYS;else process.env.OVERDUE_GRACE_DAYS=prior.grace;
    await close();
  }
});

test('auth/me and a department save reuse one fresh tenant read per route and still await the database write',async()=>{
  const {db,close}=await embeddedDatabase();
  const previous=process.env.APP_ORIGINS;
  process.env.APP_ORIGINS='http://localhost:3000';
  try{
    const email='owner@example.test';
    await seed(db,{adminEmail:'platform@example.test',adminPassword:'SyntheticPlatform7!',ownerEmail:email,ownerPassword:'SyntheticOwner8!',companyCode:'SAVE-PERF-QA'});
    const company=await db.tenant.update({where:{code:'SAVE-PERF-QA'},data:{status:'ACTIVE',plan:'ENTERPRISE',expiresAt:new Date(Date.now()+86400000)}});
    const role=await db.role.findUniqueOrThrow({where:{code:'HR_ADMIN'}});
    const user=await db.user.findFirstOrThrow({where:{tenantId:company.id,email}});
    await db.user.update({where:{id:user.id},data:{roleId:role.id}});
    const cookie='synthetic-save-test-cookie',csrf='synthetic-save-csrf';
    await db.session.create({data:{tenantId:company.id,userId:user.id,tokenHash:digest(cookie),csrf,expiresAt:new Date(Date.now()+86400000),ip:'192.0.2.2',userAgent:'test'}});
    let tenantReads=0;
    const instrumented=db.$extends({query:{tenant:{findUnique({args,query}){
      tenantReads++;return query(args);
    }}}}) as unknown as Database;
    const api=new Api(instrumented);
    const call=(path:string,method='GET',body?:unknown)=>api.handle({path,method,body,query:{},ip:'192.0.2.2',
      cookies:{tcw_hr_session_v2:cookie},headers:{Origin:'http://localhost:3000',origin:'http://localhost:3000','x-peopleos-portal':'TENANT','x-csrf-token':csrf}} as unknown as Request,{} as Response);

    const me=await call('/api/auth/me');
    assert.equal(tenantReads,1);assert.equal((me as {company:{id:string}}).company.id,company.id);
    tenantReads=0;
    const created=await call('/api/departments','POST',{name:'Synthetic Saved Department',code:'SYN-QA'});
    assert.equal(tenantReads,1);
    const saved=await db.department.findFirstOrThrow({where:{tenantId:company.id,code:'SYN-QA'}});
    assert.equal((created as {id:string}).id,saved.id);
    assert.equal(await db.auditLog.count({where:{tenantId:company.id,entityId:saved.id}}),1);
    await db.tenant.update({where:{id:company.id},data:{status:'EXPIRED',expiresAt:new Date(Date.now()-86400000)}});
    await assert.rejects(call('/api/payroll','POST',{month:'2026-11'}),/plan has ended/);
    await db.tenant.update({where:{id:company.id},data:{status:'SUSPENDED',profile:{suspensionReason:'MANUAL'}}});
    await assert.rejects(call('/api/auth/me'),/suspended/);
  }finally{
    if(previous===undefined)delete process.env.APP_ORIGINS;else process.env.APP_ORIGINS=previous;
    await close();
  }
});
