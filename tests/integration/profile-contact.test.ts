import test from 'node:test';
import assert from 'node:assert/strict';
import {embeddedDatabase} from '../helpers/database';
import {ProfileContacts} from '../../apps/api/src/profile-contact';
import {AuthService} from '../../apps/api/src/auth';
import type {Context} from '../../apps/api/src/context';
import {WhatsApp} from '../../apps/api/src/whatsapp';
import {digest,hashPassword} from '../../packages/auth';
import {whatsappEmailPreference} from '../../apps/api/src/whatsapp-email-notices';

test('HR contact changes require a provider OTP bound to the signed-in account and destination',async()=>{
  const {db,close}=await embeddedDatabase();
  const settings={CONFIG_ENCRYPTION_KEY:'test-profile-contact-secret-with-thirty-two-characters',SIGNUP_WHATSAPP_OTP_TEMPLATE:'signup_otp'};
  const previous=Object.fromEntries(Object.keys(settings).map(key=>[key,process.env[key]]));
  Object.assign(process.env,settings);
  try{
    const role=await db.role.create({data:{code:'HR_ADMIN',name:'HR Admin',scope:'TENANT',permissions:[]}});
    const company=await db.tenant.create({data:{name:'Contact testing',code:'TCW-CONTACT'}});
    const currentPassword='SyntheticTestPassword8!';
    const user=await db.user.create({data:{tenantId:company.id,email:'old@example.test',name:'HR user',roleId:role.id,passwordHash:await hashPassword(currentPassword)},include:{role:true}});
    const ctx={user,session:{},tenantId:company.id,ip:'192.0.2.41'} as Context;
    const send:number[]=[];
    let whatsappCode='',emailCode='';
    const whatsapp=new WhatsApp(db);
    whatsapp.sendSignupCode=async(to,template,code)=>{
      assert.equal(to,'+919000000011');assert.equal(template.name,'signup_otp');
      whatsappCode=code;send.push(1);return true;
    };
    const service=new ProfileContacts(db,whatsapp,async payload=>{
      assert.equal(payload.to,'new@example.test');assert.equal(payload.type,'CONTACT_VERIFICATION');emailCode=payload.code;send.push(2);
    });
    const phone={channel:'whatsapp',destination:'+919000000011'};
    const email={channel:'email',destination:'new@example.test'};
    await assert.rejects(service.issue(ctx,{...email,destination:'invalid',currentPassword}));
    await assert.rejects(service.issue({...ctx,session:{proxyParentSessionId:'proxy'}},{...email,currentPassword}),/Sign in/);
    await assert.rejects(whatsappEmailPreference(db,ctx,'PUT',{enabled:true,consent:true,phone:phone.destination}),/Verify your mobile/);
    assert.equal(send.length,0);
    const issuedPhone=await service.issue(ctx,{...phone,currentPassword});
    const issuedEmail=await service.issue(ctx,{...email,currentPassword});
    assert.equal(Object.hasOwn(issuedPhone,'code'),false);
    assert.equal(Object.hasOwn(issuedEmail,'code'),false);
    await assert.rejects(service.confirm(ctx,{...phone,id:issuedPhone.id,code:whatsappCode==='123456'?'654321':'123456'}),/incorrect/);
    await assert.rejects(service.confirm(ctx,{...phone,destination:'+919000000012',id:issuedPhone.id,code:whatsappCode}),/no longer valid/);
    const reset=await db.passwordReset.create({data:{tenantId:company.id,userId:user.id,tokenHash:digest('old-reset'),expiresAt:new Date(Date.now()+60000)}});
    assert.equal((await db.user.findUniqueOrThrow({where:{id:user.id}})).registeredMobile,null);
    await service.confirm(ctx,{...phone,id:issuedPhone.id,code:whatsappCode});
    await assert.rejects(service.confirm(ctx,{...phone,id:issuedPhone.id,code:whatsappCode}),/no longer valid/);
    await whatsappEmailPreference(db,ctx,'PUT',{enabled:true,consent:true,phone:'+919000000012'});
    await service.confirm(ctx,{...email,id:issuedEmail.id,code:emailCode});
    const saved=await db.user.findUniqueOrThrow({where:{id:user.id},include:{role:true}});
    assert.equal(saved.email,email.destination);
    assert.equal(saved.whatsappNotificationPhone,phone.destination);
    assert.equal(new AuthService(db).publicUser(saved).emailVerified,true);
    assert.equal(await db.passwordReset.findUnique({where:{id:reset.id}}),null);
    for(const [code,scope] of [['EMPLOYEE','TENANT'],['SUPER_ADMIN','PLATFORM']] as const){
      const otherRole=await db.role.create({data:{code,name:code,scope,permissions:[]}});
      const tenantId=scope==='PLATFORM'?null:company.id;
      const other=await db.user.create({data:{tenantId,email:`${code.toLowerCase()}@example.test`,name:code,roleId:otherRole.id,passwordHash:user.passwordHash},include:{role:true}});
      const otherContext={...ctx,tenantId,user:other};
      const duplicateUser=await db.user.create({data:{tenantId,email:`duplicate-${code.toLowerCase()}@example.test`,name:code,roleId:otherRole.id,passwordHash:user.passwordHash},include:{role:true}});
      const duplicateContext={...otherContext,user:duplicateUser};
      await assert.rejects(service.issue(duplicateContext,{...email,destination:email.destination.toUpperCase(),currentPassword}),/already uses this email/);
      await assert.rejects(service.issue(duplicateContext,{...phone,destination:'+91 90000 00011',currentPassword}),/already uses this mobile/);
      const destination=`new-${code.toLowerCase()}@example.test`;
      let codeSent='';
      const otherService=new ProfileContacts(db,whatsapp,async payload=>{assert.equal(payload.to,destination);codeSent=payload.code;});
      const input={channel:'email',destination};
      const issued=await otherService.issue(otherContext,{...input,currentPassword});
      await assert.rejects(otherService.confirm(ctx,{...input,id:issued.id,code:codeSent}),/no longer valid/);
      const result=await otherService.confirm(otherContext,{...input,id:issued.id,code:codeSent});
      assert.equal(result.verified,true);
      assert.equal((await db.user.findUniqueOrThrow({where:{id:other.id}})).verifiedEmail,destination);
    }

  }finally{
    for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;
    await close();
  }
});
