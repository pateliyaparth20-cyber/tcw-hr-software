import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createApp} from '../../apps/api/src/app';
import {RoleOnboarding} from '../../apps/api/src/role-onboarding';
import {SignupVerification} from '../../apps/api/src/signup-verification';
import {WhatsApp} from '../../apps/api/src/whatsapp';
import {buildEmailHtml} from '../../packages/email';
import {seed} from '../../prisma/seed';
import {embeddedDatabase} from '../helpers/database';

test('role creation authenticates the creator, then requires both contacts and a new password',async()=>{
  process.env.NODE_ENV='test';
  process.env.APP_ORIGINS='http://localhost:3000';
  process.env.CONFIG_ENCRYPTION_KEY=randomBytes(32).toString('hex');
  process.env.SIGNUP_WHATSAPP_OTP_TEMPLATE='signup_otp';
  const {db,close}=await embeddedDatabase();
  const ownerPassword='SyntheticRoleCreator7!';
  const ownerEmail='role-owner@example.test';
  const email='new-hr-user@example.test';
  const mobile='+919000000045';
  await seed(db,{companyCode:'ROLE-QA',ownerEmail,ownerPassword,adminEmail:'role-platform@example.test',adminPassword:'SyntheticPlatform8!'});
  const {app,api,io}=await createApp(db);
  const whatsapp=new WhatsApp(db);
  const emailCodes:string[]=[],whatsappCodes:string[]=[];
  whatsapp.sendSignupCode=async (destination,template,code)=>{
    assert.equal(destination,mobile);assert.equal(template.name,'signup_otp');whatsappCodes.push(code);return true;
  };
  const delivery=new SignupVerification(db,whatsapp,async payload=>{
    assert.equal(payload.to,email);assert.match(buildEmailHtml(payload),/first sign-in screen/);emailCodes.push(String(payload.code));
  });
  api.roleOnboarding=new RoleOnboarding(db,delivery);
  await app.listen(0,'127.0.0.1');
  const base='http://127.0.0.1:'+(app.getHttpServer().address() as {port:number}).port+'/api/';
  type Session={cookie:string;csrf:string};
  async function call(path:string,method:string,body?:unknown,session?:Session){
    const response=await fetch(base+path,{method,headers:{Origin:'http://localhost:3000','X-PeopleOS-Portal':'TENANT',...(session?{Cookie:session.cookie,'X-CSRF-Token':session.csrf}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
    return {status:response.status,data:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function login(email:string,password:string){
    return call('auth/login','POST',{email,password,companyCode:'ROLE-QA'});
  }
  try{
    const admin=await login(ownerEmail,ownerPassword);
    assert.equal(admin.status,200);
    const creator={cookie:admin.cookie!,csrf:admin.data.csrf};
    const userInput={name:'New HR colleague',email,mobile:'+91 90000 00045',role:'HR_EXECUTIVE',active:true};
    assert.equal((await call('users','POST',userInput,creator)).status,400);
    assert.equal((await call('users','POST',{...userInput,currentPassword:'incorrect'},creator)).status,400);
    assert.equal((await call('users','POST',{...userInput,currentPassword:ownerPassword,password:'CustomTemp7!'},creator)).status,400);
    assert.equal(await db.user.count({where:{email}}),0);
    assert.equal(await db.outbox.count(),0);
    const created=await call('users','POST',{...userInput,currentPassword:ownerPassword},creator);
    assert.equal(created.status,200,JSON.stringify(created.data));
    assert.equal(created.data.temporaryPassword,undefined);
    assert.equal(created.data.onboardingMobile,undefined);
    const notice=await db.outbox.findFirstOrThrow({where:{kind:'EMAIL'}});
    const message=notice.payload as Record<string,string>;
    const temporaryPassword=message.tempPassword;
    assert.equal(message.to,email);assert.equal(message.name,userInput.name);
    assert.ok(temporaryPassword);assert.notEqual(temporaryPassword,ownerPassword);
    assert.match(buildEmailHtml(message),/verify your email and WhatsApp number/);
    assert.equal((await call('users','POST',{...userInput,email:'duplicate@example.test',currentPassword:ownerPassword},creator)).status,409);
    assert.deepEqual(emailCodes,[]);assert.deepEqual(whatsappCodes,[]);
    assert.equal((await login(created.data.loginId,ownerPassword)).status,401);
    const first=await login(created.data.loginId,temporaryPassword);
    assert.equal(first.status,200);assert.equal(first.data.user.roleOnboarding,'contacts');
    assert.deepEqual(first.data.user.permissions,[]);
    const pending={cookie:first.cookie!,csrf:first.data.csrf};
    const nextPassword='NewSyntheticPrivate88!';
    for(const path of ['employees','auth/profile','company'])assert.equal((await call(path,'GET',undefined,pending)).status,403,path);
    assert.equal((await call('auth/change-password','POST',{currentPassword:temporaryPassword,password:nextPassword},pending)).status,403);
    assert.equal((await call('auth/role-onboarding/request','POST',{},creator)).status,404);
    const sent=await call('auth/role-onboarding/request','POST',{},pending);
    assert.equal(sent.status,200,JSON.stringify(sent.data));
    assert.equal(emailCodes.length,1);assert.equal(whatsappCodes.length,1);
    assert.notEqual(emailCodes[0],whatsappCodes[0]);
    assert.equal((await call('auth/role-onboarding/request','POST',{},pending)).data.id,sent.data.id);
    assert.equal((await call('auth/role-onboarding/request','POST',{resend:true},pending)).status,429);
    assert.equal(emailCodes.length,1);assert.equal(whatsappCodes.length,1);
    const codePayload={id:sent.data.id,emailCode:emailCodes[0],whatsappCode:whatsappCodes[0]};
    await assert.rejects(delivery.verify(codePayload,email,mobile),/expired/);
    assert.equal((await call('auth/role-onboarding/confirm','POST',{...codePayload,whatsappCode:emailCodes[0]},pending)).status,400);
    assert.equal((await call('auth/me','GET',undefined,pending)).data.user.roleOnboarding,'contacts');
    assert.equal((await call('auth/role-onboarding/confirm','POST',codePayload,pending)).status,200);
    const verified=await call('auth/me','GET',undefined,pending);
    assert.equal(verified.data.user.roleOnboarding,'password');
    assert.equal(verified.data.user.emailVerified,true);
    assert.equal(verified.data.user.registeredMobile,mobile);
    assert.equal((await call('employees','GET',undefined,pending)).status,403);
    assert.equal((await call('auth/change-password','POST',{currentPassword:temporaryPassword,password:nextPassword},pending)).status,200);
    assert.equal((await call('auth/me','GET',undefined,pending)).status,401);
    assert.equal((await login(created.data.loginId,temporaryPassword)).status,401);
    const normal=await login(created.data.loginId,nextPassword);
    assert.equal(normal.status,200);assert.equal(normal.data.user.roleOnboarding,undefined);
    assert.equal(normal.data.user.mustChangePassword,false);
    assert.equal((await call('employees','GET',undefined,{cookie:normal.cookie!,csrf:normal.data.csrf})).status,200);
  }finally{
    io.close();await app.close();await close();
  }
});
