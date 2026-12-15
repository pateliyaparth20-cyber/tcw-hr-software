import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {io as connectSocket, type Socket} from 'socket.io-client';
import {createApp} from '../../apps/api/src/app';
import {digest,hashPassword} from '../../packages/auth';
import {seed} from '../../prisma/seed';
import {embeddedDatabase} from '../helpers/database';

function waitForSocketEvent(socket:Socket,event:'connect'|'disconnect'){
  return new Promise<string|undefined>((resolve,reject)=>{
    const handler=(reason?:string)=>{clearTimeout(timer);resolve(reason);};
    const timer=setTimeout(()=>{socket.off(event,handler);reject(new Error('Socket timed out: '+event));},3000);
    socket.once(event,handler);
  });
}

test('company account deletion requires matching confirmation, fresh password and tenant authority, and revokes credentials',async()=>{
  process.env.NODE_ENV='test';
  process.env.APP_ORIGINS='http://localhost:3000';
  process.env.CONFIG_ENCRYPTION_KEY=randomBytes(32).toString('hex');
  process.env.EMAIL_OUTBOX_ENABLED='false';
  const {db,pg,close}=await embeddedDatabase();
  const password='SyntheticDeleteOwner99!';
  const ownerEmail='delete-owner@example.test';
  await seed(db,{companyCode:'DELETE-QA',ownerEmail,ownerPassword:password,adminEmail:'delete-platform@example.test',adminPassword:password});
  const {app,io}=await createApp(db);
  await app.listen(0,'127.0.0.1');
  const base='http://127.0.0.1:'+(app.getHttpServer().address() as {port:number}).port+'/api/';
  type Session={cookie:string;csrf:string};
  async function call(path:string,method:string,body?:unknown,session?:Session){
    const response=await fetch(base+path,{method,headers:{Origin:'http://localhost:3000','X-PeopleOS-Portal':'TENANT',...(session?{Cookie:session.cookie,'X-CSRF-Token':session.csrf}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
    return {status:response.status,data:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function login(email:string):Promise<Session>{
    const res=await call('auth/login','POST',{email,password,companyCode:'DELETE-QA'});
    assert.equal(res.status,200,JSON.stringify(res.data));
    return {cookie:res.cookie!,csrf:res.data.csrf};
  }
  let targetSocket:Socket|undefined;
  try{
    const tenant=await db.tenant.findUniqueOrThrow({where:{code:'DELETE-QA'}});
    const otherTenant=await db.tenant.create({data:{code:'OTHER-QA',name:'Other QA'}});
    const owner=await db.user.findFirstOrThrow({where:{email:ownerEmail}});
    const roles=await db.role.findMany({where:{code:{in:['COMPANY_OWNER','HR_ADMIN','HR_EXECUTIVE','SUPER_ADMIN','EMPLOYEE']}}});
    const roleId=(code:string)=>roles.find(role=>role.code===code)!.id;
    const passwordHash=await hashPassword(password);
    const create=(code:string,loginId:string,tenantId=tenant.id,employeeId?:string)=>db.user.create({data:{
      tenantId,loginId,email:loginId.toLowerCase()+'@example.test',name:'Synthetic '+loginId,roleId:roleId(code),
      passwordHash,employeeId,
    }});
    const target=await create('HR_ADMIN','TARGET-ADM');
    const otherOwner=await create('COMPANY_OWNER','SECOND-OWNER');
    const outsider=await create('HR_ADMIN','OUTSIDER',otherTenant.id);
    const platform=await create('SUPER_ADMIN','PLATFORM-SCOPE');
    const employee=await db.employee.create({data:{tenantId:tenant.id,employeeCode:'SYNTHETIC',firstName:'Synthetic',lastName:'Employee',email:'record@example.test',joiningDate:new Date()}});
    const linked=await create('HR_ADMIN','LINKED',tenant.id,employee.id);
    const employeeAccess=await create('EMPLOYEE','EMPLOYEE-ACCESS');
    const unprivileged=await create('HR_EXECUTIVE','NO-MANAGE');
    const legacy=await db.user.create({data:{tenantId:tenant.id,roleId:roleId('HR_ADMIN'),name:'Synthetic Legacy',email:'legacy@example.test',passwordHash}});
    const ownerSession=await login(ownerEmail);
    const targetSession=await login(target.email);
    const list=await call('users','GET',undefined,targetSession);
    assert.equal(list.data.items.find((item:{id:string})=>item.id===owner.id).isCompanyOwner,true);
    assert.equal(list.data.items.find((item:{id:string})=>item.id===target.id).isCompanyOwner,false);
    const otherSession=await login(unprivileged.email);
    const path='users/'+target.id;
    const payload={confirmation:target.loginId,currentPassword:password};
    async function reject(uid:string,confirmation:string,status:number,session=ownerSession){
      assert.equal((await call('users/'+uid,'DELETE',{confirmation,currentPassword:password},session)).status,status);
    }

    assert.equal((await call(path,'DELETE',payload)).status,401);
    assert.equal((await call(path,'DELETE',payload,{...ownerSession,csrf:'bad'})).status,403);
    assert.equal((await call(path,'DELETE',{},ownerSession)).status,400);
    assert.equal((await call(path,'DELETE',{...payload,currentPassword:'incorrect'},ownerSession)).status,400);
    await reject(target.id,'TARGET-ADm',400);
    await reject(target.id,target.loginId!,403,otherSession);
    await reject(owner.id,owner.loginId??owner.email,403);
    await reject(owner.id,owner.loginId??owner.email,403,targetSession);
    await reject(otherOwner.id,otherOwner.loginId!,403);
    await reject(linked.id,linked.loginId!,403);
    await reject(employeeAccess.id,employeeAccess.loginId!,403);
    await reject(outsider.id,outsider.loginId!,404);
    await reject(platform.id,platform.loginId!,404);
    // A direct forged proxy indicator is not necessary; use a genuine persisted proxy child session.
    const platformActor=await db.user.findFirstOrThrow({where:{email:'delete-platform@example.test'}});
    const parent=await db.session.create({data:{userId:platformActor.id,tokenHash:digest('synthetic-platform-parent'),csrf:'synthetic-platform-csrf',userAgent:'test',ip:'127.0.0.1',expiresAt:new Date(Date.now()+60000)}});
    const proxyRaw='synthetic-proxy-token-for-delete';
    await db.session.create({data:{userId:platformActor.id,tenantId:tenant.id,tokenHash:digest(proxyRaw),csrf:'synthetic-proxy-csrf',userAgent:'test',ip:'127.0.0.1',expiresAt:new Date(Date.now()+60000),proxyParentSessionId:parent.id}});
    await reject(target.id,target.loginId!,403,{cookie:'tcw_hr_session_v2='+proxyRaw,csrf:'synthetic-proxy-csrf'});

    await db.userSecurity.create({data:{userId:target.id}});
    await db.passwordReset.create({data:{tenantId:tenant.id,userId:target.id,tokenHash:'synthetic-reset',expiresAt:new Date(Date.now()+60000)}});
    await db.pushSubscription.create({data:{tenantId:tenant.id,userId:target.id,p256dh:'public-key',auth:'synthetic',endpoint:'https://push.example.test/target'}});
    const pending=await db.outbox.create({data:{tenantId:tenant.id,kind:'EMAIL',payload:{type:'HR_USER_LOGIN',to:target.email,tempPassword:'not-a-real-password'}}});
    const unrelated=await db.outbox.create({data:{tenantId:otherTenant.id,kind:'EMAIL',payload:{type:'HR_USER_LOGIN',to:target.email}}});
    const history=await db.auditLog.create({data:{tenantId:tenant.id,actorId:target.id,action:'HISTORY',entity:'payroll'}});
    const beforeEmployees=await db.employee.count({where:{tenantId:tenant.id}});
    assert.equal((await call('auth/me','GET',undefined,targetSession)).status,200);
    await pg.exec("ALTER TABLE audit_logs ADD CONSTRAINT synthetic_audit_failure CHECK (action <> 'USER_DELETED')");
    assert.equal((await call(path,'DELETE',payload,ownerSession)).status,500);
    assert.equal((await call('auth/me','GET',undefined,targetSession)).status,200);
    assert.equal(await db.userSecurity.count({where:{userId:target.id}}),1);
    assert.equal(await db.outbox.count({where:{id:pending.id}}),1);
    await pg.exec('ALTER TABLE audit_logs DROP CONSTRAINT synthetic_audit_failure');
    targetSocket=connectSocket(new URL(base).origin,{autoConnect:false,reconnection:false,transports:['websocket'],extraHeaders:{Cookie:targetSession.cookie,'X-PeopleOS-Portal':'TENANT'}});
    const connected=waitForSocketEvent(targetSocket,'connect');
    targetSocket.connect();await connected;
    const disconnected=waitForSocketEvent(targetSocket,'disconnect');
    const removed=await call(path,'DELETE',payload,ownerSession);
    assert.deepEqual(removed.data,{ok:true,deleted:true,id:target.id});assert.equal(removed.status,200);
    assert.equal(await disconnected,'io server disconnect');
    assert.equal(await db.user.count({where:{id:target.id}}),0);
    assert.equal(await db.session.count({where:{userId:target.id}}),0);
    assert.equal(await db.userSecurity.count({where:{userId:target.id}}),0);
    assert.equal(await db.passwordReset.count({where:{userId:target.id}}),0);
    assert.equal(await db.pushSubscription.count({where:{userId:target.id}}),0);
    assert.equal(await db.outbox.count({where:{id:pending.id}}),0);
    assert.equal(await db.outbox.count({where:{id:unrelated.id}}),1);
    assert.equal(await db.auditLog.count({where:{id:history.id}}),1);
    assert.equal(await db.employee.count({where:{tenantId:tenant.id}}),beforeEmployees);
    assert.equal(await db.role.count({where:{id:roleId('HR_ADMIN')}}),1);
    assert.equal(await db.user.count({where:{id:{in:[owner.id,otherOwner.id,outsider.id,linked.id,employeeAccess.id,unprivileged.id]}}}),6);
    const audit=await db.auditLog.findFirstOrThrow({where:{entityId:target.id,action:'USER_DELETED'}});
    assert.equal(audit.actorId,owner.id);
    assert.deepEqual(audit.before,{role:'HR_ADMIN',active:true});assert.deepEqual(audit.after,{permanent:true});
    assert.equal((await call('auth/me','GET',undefined,targetSession)).status,401);
    assert.equal((await call('auth/login','POST',{email:target.email,password,companyCode:'DELETE-QA'})).status,401);
    await reject(target.id,target.loginId!,404);
    await reject(legacy.id,legacy.email,200);
  }finally{
    targetSocket?.close();io.close();await app.close();await close();
  }
});
