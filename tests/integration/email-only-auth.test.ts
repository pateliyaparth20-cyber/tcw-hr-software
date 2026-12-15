import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../../apps/api/src/app';
import {digest,hashPassword} from '../../packages/auth';
import {seed} from '../../prisma/seed';
import {embeddedDatabase} from '../helpers/database';

test('email-only sign-in and private scoped recovery never select an arbitrary account',async()=>{
  process.env.NODE_ENV='test';process.env.APP_ORIGINS='http://localhost:3000,http://localhost:3001';
  process.env.EMAIL_OUTBOX_ENABLED='false';
  const {db,close}=await embeddedDatabase();
  const mailbox='same-person@example.test',sharedPassword='SyntheticBoth89!',secondPassword='SyntheticOther76!',platformPassword='SyntheticPlatform78!';
  await seed(db,{companyCode:'ALPHA-EMAIL',ownerEmail:mailbox,ownerPassword:sharedPassword,adminEmail:mailbox,adminPassword:platformPassword});
  const alpha=await db.tenant.findUniqueOrThrow({where:{code:'ALPHA-EMAIL'}});
  const beta=await db.tenant.create({data:{code:'BETA-EMAIL',name:'Beta Workspace',status:'ACTIVE',plan:'ENTERPRISE'}});
  const gamma=await db.tenant.create({data:{code:'GAMMA-EMAIL',name:'Archived Workspace',status:'ARCHIVED',plan:'ENTERPRISE'}});
  const platform=await db.user.findFirstOrThrow({where:{email:mailbox,tenantId:null}});
  const role=await db.role.findUniqueOrThrow({where:{code:'HR_ADMIN'}});
  const sharedHash=await hashPassword(sharedPassword),secondHash=await hashPassword(secondPassword);
  const b=await db.user.create({data:{tenantId:beta.id,roleId:role.id,email:mailbox,passwordHash:secondHash,loginId:'BETA-HR',name:'Beta User'}});
  const c=await db.user.create({data:{tenantId:gamma.id,roleId:role.id,email:mailbox,passwordHash:sharedHash,name:'Archived User'}});
  const appState=await createApp(db),{app,io}=appState;
  await app.listen(0,'127.0.0.1');
  const base='http://127.0.0.1:'+(app.getHttpServer().address() as {port:number}).port+'/api/auth/';
  async function call(path:string,body:Record<string,unknown>){
    const response=await fetch(base+path,{method:'POST',headers:{
      'Content-Type':'application/json',Origin:body.scope==='PLATFORM'?'http://localhost:3001':'http://localhost:3000',
    },body:JSON.stringify(body)});
    return {status:response.status,data:await response.json(),cookie:response.headers.get('set-cookie')};
  }
  const tenant={scope:'TENANT',email:mailbox};
  const platformInput={scope:'PLATFORM',email:mailbox};
  try{
    let reply=await call('login',{...tenant,email:mailbox.toUpperCase(),password:sharedPassword});
    assert.equal(reply.status,200,JSON.stringify(reply.data));assert.equal(reply.data.company.id,alpha.id);
    reply=await call('login',{...tenant,password:secondPassword});
    assert.equal(reply.status,200,JSON.stringify(reply.data));assert.equal(reply.data.company.id,beta.id);
    reply=await call('login',{...platformInput,password:platformPassword});
    assert.equal(reply.status,200,JSON.stringify(reply.data));assert.equal(reply.data.user.id,platform.id);
    assert.match(reply.cookie??'',/tcw_admin_session_v2/);
    assert.equal((await call('login',{...tenant,password:platformPassword})).status,401);
    assert.equal((await call('login',{...tenant,password:sharedPassword,workspaceId:beta.id})).status,401);
    assert.equal((await call('login',{...tenant,password:sharedPassword,workspaceId:gamma.id})).status,401);
    assert.equal((await call('login',{...platformInput,password:platformPassword,workspaceId:alpha.id})).status,400);
    reply=await call('login',{email:'BETA-HR',companyCode:beta.code,password:secondPassword});
    assert.equal(reply.status,200,JSON.stringify(reply.data));assert.equal(reply.data.user.id,b.id);
    await db.user.update({where:{id:b.id},data:{passwordHash:sharedHash}});
    const beforeSelection=await db.session.count();
    reply=await call('login',{...tenant,password:sharedPassword});
    assert.equal(reply.status,200);
    assert.deepEqual(reply.data,{workspaceSelectionRequired:true,workspaces:[{id:beta.id,name:beta.name},{id:alpha.id,name:alpha.name}].sort((a,b)=>a.name.localeCompare(b.name))});
    assert.equal(reply.cookie,null);assert.equal(await db.session.count(),beforeSelection);
    await db.userSecurity.create({data:{userId:b.id,enabled:true,recoveryHashes:[digest('0123456789ABCDEF')]}});
    reply=await call('login',{...tenant,password:sharedPassword,workspaceId:beta.id});
    assert.deepEqual(reply.data,{twoFactorRequired:true});assert.equal(reply.cookie,null);
    assert.equal(await db.session.count(),beforeSelection);
    assert.equal((await call('login',{...tenant,password:sharedPassword,workspaceId:beta.id,twoFactorCode:'invalid'})).status,401);
    const withFactor={...tenant,password:sharedPassword,workspaceId:beta.id,twoFactorCode:'0123-4567-89AB-CDEF'};
    reply=await call('login',withFactor);
    assert.equal(reply.data.user.id,b.id);
    assert.equal((await call('login',withFactor)).status,401);

    const missing=await call('forgot-password',{scope:'TENANT',email:'unknown@example.test'});
    const mismatched=await call('forgot-password',{...tenant,companyCode:'WRONG-CODE'});
    const recovery=await call('forgot-password',tenant);
    assert.equal(recovery.status,200);assert.deepEqual(recovery.data,missing.data);assert.deepEqual(recovery.data,mismatched.data);
    assert.equal(await db.passwordReset.count({where:{userId:c.id}}),0);
    const tenantResets=await db.outbox.findMany({where:{kind:'EMAIL',payload:{path:['type'],equals:'PASSWORD_RESET'}}});
    assert.deepEqual(new Set(tenantResets.map(row=>row.tenantId)),new Set([alpha.id,beta.id]));
    const betaMail=tenantResets.find(row=>row.tenantId===beta.id)!;
    const betaPayload=betaMail.payload as Record<string,string>;
    assert.equal(betaPayload.to,mailbox);assert.match(betaPayload.subject,/Beta Workspace/);
    const betaToken=new URL(betaPayload.resetUrl).searchParams.get('token')!;
    assert.equal(await db.passwordReset.count({where:{userId:b.id,tokenHash:digest(betaToken)}}),1);
    assert.equal((await call('forgot-password',tenant)).status,200);
    assert.equal(await db.passwordReset.count(),2);
    assert.equal((await call('forgot-password',platformInput)).status,200);
    const platformReset=await db.passwordReset.findFirstOrThrow({where:{tenantId:null,userId:platform.id}});
    assert.notEqual(platformReset.tokenHash,digest(betaToken));
    assert.equal(await db.passwordReset.count(),3);
  }finally{
    io.close();await app.close();await close();
  }
});
