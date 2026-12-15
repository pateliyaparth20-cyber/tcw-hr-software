import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {io as connectSocket} from 'socket.io-client';
import {AuthService} from '../../apps/api/src/auth';
import {createApp} from '../../apps/api/src/app';
import {SignupVerification} from '../../apps/api/src/signup-verification';
import {WhatsApp} from '../../apps/api/src/whatsapp';
import {digest,hashPassword} from '../../packages/auth';
import {seed} from '../../prisma/seed';
import {embeddedDatabase} from '../helpers/database';

test('verified self-service trial gates direct routes until plan and welcome are saved without touching billing',async()=>{
  process.env.NODE_ENV='test';
  process.env.APP_ORIGINS='http://localhost:3000';
  process.env.PUBLIC_SIGNUP_ENABLED='true';
  process.env.SIGNUP_WHATSAPP_OTP_TEMPLATE='synthetic_signup';
  process.env.CONFIG_ENCRYPTION_KEY='synthetic-fixture-config-key-not-production';
  process.env.EMAIL_OUTBOX_ENABLED='false';
  const {db,close}=await embeddedDatabase();
  await seed(db,{adminEmail:'platform@example.test',adminPassword:'SyntheticPlatform99!',ownerEmail:'legacy@example.test',
    ownerPassword:'SyntheticLegacy99!',companyCode:'LEGACY-QA'});
  await db.tenant.update({where:{code:'LEGACY-QA'},data:{status:'ACTIVE'}});
  await db.platformSetting.upsert({where:{key:'billing-payment'},create:{key:'billing-payment',value:{gstPercent:12,pricesIncludeGst:true,upiId:'not-disclosed'}},
    update:{value:{gstPercent:12,pricesIncludeGst:true,upiId:'not-disclosed'}}});
  const {app,api,io}=await createApp(db);
  const whatsapp=new WhatsApp(db);
  let emailCode='',whatsappCode='';
  whatsapp.sendSignupCode=async(_destination,_template,code)=>{whatsappCode=code;return true;};
  const verification=new SignupVerification(db,whatsapp,async payload=>{emailCode=String(payload.code);});
  api.auth=new AuthService(db,verification);
  await app.listen(0,'127.0.0.1');
  const base='http://127.0.0.1:'+(app.getHttpServer().address() as {port:number}).port+'/api/';
  type Session={cookie:string;csrf:string};
  const call=async(path:string,method='GET',body?:unknown,session?:Session)=>{
    const response=await fetch(base+path,{method,headers:{Origin:'http://localhost:3000','X-PeopleOS-Portal':'TENANT',
      ...(session?{Cookie:session.cookie,'X-CSRF-Token':session.csrf}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},
      ...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:response.status,data:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
  };
  const socketAccess=async(session:Session)=>{
    const socket=connectSocket(new URL(base).origin,{autoConnect:false,reconnection:false,transports:['websocket'],
      extraHeaders:{Cookie:session.cookie,'X-PeopleOS-Portal':'TENANT',Origin:'http://localhost:3000'}});
    try{
      return await new Promise<string>((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error('Socket did not report access result.')),3000);
        socket.once('connect',()=>{clearTimeout(timer);resolve('connected');});
        socket.once('connect_error',(error:Error)=>{clearTimeout(timer);resolve(error.message);});
        socket.connect();
      });
    }finally{socket.close();}
  };
  try{
    const credentials={companyName:'New Trial Workspace',ownerName:'Trial Founder',ownerEmail:'founder@example.test',phone:'+919000000013',
      password:'SyntheticFounder99!',acceptTerms:true,contactConsent:true};
    const issued=await verification.issue({ownerEmail:credentials.ownerEmail,phone:credentials.phone,allowWhatsAppCode:true},'192.0.2.43');
    const created=await call('auth/signup','POST',{...credentials,verification:{id:issued.id,emailCode,whatsappCode}});
    assert.equal(created.status,200,JSON.stringify(created.data));
    const founder={cookie:created.cookie!,csrf:created.data.csrf};
    const tid=created.data.company.id,founderId=created.data.user.id;
    const before=await db.tenant.findUniqueOrThrow({where:{id:tid}});
    assert.deepEqual(created.data.company.profile.trialOnboarding,{state:'CHOOSE_PLAN'});
    assert.equal(await db.notification.count({where:{tenantId:tid}}),0);
    const routineBefore={status:before.status,plan:before.plan,employeeLimit:before.employeeLimit,expiresAt:before.expiresAt};
    const legacyLogin=await call('auth/login','POST',{scope:'TENANT',email:'legacy@example.test',password:'SyntheticLegacy99!'});
    assert.equal(legacyLogin.status,200);
    const legacy={cookie:legacyLogin.cookie!,csrf:legacyLogin.data.csrf};
    assert.equal((await call('employees','GET',undefined,legacy)).status,200);
    assert.equal((await call('subscription/trial-onboarding','POST',{action:'ENTER_WORKSPACE'},legacy)).status,404);

    const profile=(await call('auth/me','GET',undefined,founder)).data.company.profile;
    assert.deepEqual(profile.trialOnboarding,{state:'CHOOSE_PLAN'});
    const path='subscription/trial-onboarding';
    const plan={action:'SELECT_PLAN',plan:'ENTERPRISE',cycle:'YEARLY'};
    assert.equal((await call(path,'POST',plan,{...founder,csrf:'invalid'})).status,403);
    assert.equal((await call(path,'POST',{...plan,tenantId:randomUUID()},founder)).status,400);
    assert.equal((await call(path,'POST',{action:'ENTER_WORKSPACE'},founder)).status,409);
    assert.equal((await call(path,'POST',{...plan,plan:'UNPUBLISHED'},founder)).status,400);
    const unavailable=await call(path,'POST',plan,founder);assert.equal(unavailable.status,409);assert.match(unavailable.data.message,/billing cycle is not available/);
    await db.plan.update({where:{name:'ENTERPRISE'},data:{yearlyPrice:1200000,yearlyDiscountPercent:100}});
    assert.equal((await call(path,'POST',plan,founder)).status,409);
    assert.deepEqual((await call('auth/me','GET',undefined,founder)).data.company.profile.trialOnboarding,{state:'CHOOSE_PLAN'});
    assert.equal(await db.auditLog.count({where:{tenantId:tid,action:'TRIAL_ONBOARDING_PLAN_SELECTED'}}),0);
    await db.plan.update({where:{name:'ENTERPRISE'},data:{yearlyDiscountPercent:15}});
    const role=await db.role.findUniqueOrThrow({where:{code:'HR_ADMIN'}});
    const outsider=await db.user.create({data:{tenantId:tid,name:'Second HR Admin',email:'non-founder@example.test',roleId:role.id,passwordHash:await hashPassword('SyntheticOther99!')}});
    const raw='synthetic-non-founder-auth',csrf='non-founder-csrf';
    await db.session.create({data:{tenantId:tid,userId:outsider.id,tokenHash:digest(raw),csrf,expiresAt:new Date(Date.now()+3600000),ip:'192.0.2.1',userAgent:'test'}});
    assert.equal((await call(path,'POST',plan,{cookie:'tcw_hr_session_v2='+raw,csrf})).status,403);

    const catalog=await call('subscription','GET',undefined,founder);
    assert.equal(catalog.status,200);assert.deepEqual(catalog.data.trialOnboarding,{state:'CHOOSE_PLAN'});
    assert.deepEqual(new Set(catalog.data.plans.map((p:{name:string})=>p.name)),new Set(['STARTER','GROWTH','ENTERPRISE']));
    assert.equal(catalog.data.gstPercent,12);assert.equal(catalog.data.pricesIncludeGst,true);
    assert.equal(catalog.data.invoices,undefined);assert.equal(catalog.data.upi,undefined);
    const blocked=async(p:string,method='GET',body?:unknown)=>{
      const response=await call(p,method,body,founder);
      assert.equal(response.status,403,p);assert.equal(response.data.code,'TRIAL_ONBOARDING_REQUIRED',p);
    };
    await blocked('employees');
    assert.match(await socketAccess(founder),/Finish trial setup/);
    await blocked('subscription','POST',{});
    await blocked('subscription/manual-payment','POST',{});
    await blocked('subscription/gateway-checkout','POST',{});
    await blocked('subscription/checkout/'+randomUUID());
    const picked=await call(path,'POST',plan,founder);
    assert.equal(picked.status,200,JSON.stringify(picked.data));
    assert.deepEqual(picked.data,{trialOnboarding:{state:'WELCOME',selectedPlan:'ENTERPRISE',cycle:'YEARLY'}});
    assert.deepEqual((await call(path,'POST',plan,founder)).data,picked.data);
    await blocked('employees');
    const ready=await call(path,'POST',{action:'ENTER_WORKSPACE'},founder);
    assert.equal(ready.status,200,JSON.stringify(ready.data));
    assert.deepEqual(ready.data,{trialOnboarding:{state:'COMPLETE',selectedPlan:'ENTERPRISE',cycle:'YEARLY'}});
    assert.deepEqual((await call(path,'POST',{action:'ENTER_WORKSPACE'},founder)).data,ready.data);
    assert.equal((await call(path,'POST',plan,founder)).status,409);
    assert.equal((await call('employees','GET',undefined,founder)).status,200);
    assert.equal(await socketAccess(founder),'connected');
    assert.deepEqual((await call('auth/me','GET',undefined,founder)).data.company.profile.trialOnboarding,ready.data.trialOnboarding);

    const after=await db.tenant.findUniqueOrThrow({where:{id:tid}});
    assert.deepEqual({status:after.status,plan:after.plan,employeeLimit:after.employeeLimit,expiresAt:after.expiresAt},routineBefore);
    assert.equal((after.profile as any).trialOnboardingOwnerId,founderId);
    assert.equal((after.profile as any).trialStartedAt,(before.profile as any).trialStartedAt);
    assert.equal((after.profile as any).trialDays,(before.profile as any).trialDays);
    assert.deepEqual(await Promise.all([
      db.invoice.count({where:{tenantId:tid}}),db.billingCheckout.count({where:{tenantId:tid}}),
      db.billingCharge.count({where:{tenantId:tid}}),db.payment.count({where:{tenantId:tid}}),
    ]),[0,0,0,0]);
    assert.equal(await db.auditLog.count({where:{tenantId:tid,actorId:founderId,action:{startsWith:'TRIAL_ONBOARDING_'}}}),2);
    assert.equal((await call('auth/logout','POST',{},founder)).status,200);
  }finally{
    io.close();await app.close();await close();
  }
});
