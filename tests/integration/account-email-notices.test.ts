import test from 'node:test';
import assert from 'node:assert/strict';
import type {Request} from 'express';
import {embeddedDatabase} from '../helpers/database';
import {AuthService} from '../../apps/api/src/auth';
import {deliverWhatsAppEmailNotice,markEmailDelivered,whatsappEmailPreference} from '../../apps/api/src/whatsapp-email-notices';
import {WhatsApp} from '../../apps/api/src/whatsapp';
import type {Context} from '../../apps/api/src/context';

test('recovery validates company, account and scope without revealing account existence',async()=>{
  const {db,close}=await embeddedDatabase();
  try{
    const role=await db.role.create({data:{code:'TEST_HR',name:'HR',scope:'TENANT',permissions:[]}});
    const company=await db.tenant.create({data:{name:'Synthetic',code:'TCW-ALPHA'}});
    const other=await db.tenant.create({data:{name:'Other',code:'TCW-BETA'}});
    const user=await db.user.create({data:{tenantId:company.id,email:'owner@example.test',name:'Owner',roleId:role.id,passwordHash:'unused'}});
    const auth=new AuthService(db);
    const req={ip:'192.0.2.33'} as Request;
    const wrongCode=await auth.forgot({scope:'TENANT',email:user.email,companyCode:other.code},req);
    const unknownCompany=await auth.forgot({scope:'TENANT',email:user.email,companyCode:'TCW-UNKNOWN'},req);
    const wrongEmail=await auth.forgot({scope:'TENANT',email:'wrong@example.test',companyCode:company.code},req);
    const wrongScope=await auth.forgot({scope:'PLATFORM',email:user.email},req);
    assert.deepEqual(wrongCode,wrongEmail);
    assert.deepEqual(wrongScope,wrongEmail);
    assert.deepEqual(unknownCompany,wrongEmail);
    assert.equal(await db.passwordReset.count(),0);
    assert.equal(await db.outbox.count(),0);
    const codeFree=await auth.forgot({scope:'TENANT',email:user.email},req);
    assert.deepEqual(codeFree,wrongEmail);
    assert.equal(await db.passwordReset.count({where:{userId:user.id}}),1);
    await assert.rejects(auth.forgot({scope:'TENANT',email:'invalid',companyCode:company.code},req));
    const valid=await auth.forgot({scope:'TENANT',email:' OWNER@example.test ',companyCode:' tcw-alpha '},req);
    assert.deepEqual(valid,wrongEmail);
    assert.equal(await db.passwordReset.count({where:{userId:user.id}}),1);
    assert.equal(await db.outbox.count({where:{kind:'EMAIL',tenantId:company.id}}),1);
    await auth.forgot({scope:'TENANT',email:user.email,companyCode:company.code},req);
    assert.equal(await db.outbox.count(),1);
    await db.user.update({where:{id:user.id},data:{active:false}});
    await auth.forgot({scope:'TENANT',email:user.email,companyCode:company.code},req);
    assert.equal(await db.outbox.count(),1);
  }finally{await close();}
});

test('email notices contain no email secrets, are idempotent, and respect opt-out',async()=>{
  const {db,close}=await embeddedDatabase();
  const saved=process.env.WHATSAPP_EMAIL_NOTICE_TEMPLATE;
  process.env.WHATSAPP_EMAIL_NOTICE_TEMPLATE='tcw_hr_account_email_notice';
  try{
    const role=await db.role.create({data:{code:'TEST_EMP',name:'Employee',scope:'TENANT',permissions:[]}});
    const company=await db.tenant.create({data:{name:'Synthetic',code:'TCW-NOTICE'}});
    const user=await db.user.create({data:{tenantId:company.id,email:'employee@example.test',name:'Employee',roleId:role.id,passwordHash:'unused'}});
    const ctx={user:{id:user.id},session:{},tenantId:company.id} as Context;
    await assert.rejects(whatsappEmailPreference(db,ctx,'PUT',{enabled:true,consent:false,phone:'+919000000001'}));
    await assert.rejects(whatsappEmailPreference(db,ctx,'PUT',{enabled:true,consent:true,phone:'123'}));
    const noticeKind='WHATSAPP_EMAIL_NOTICE';
    const makeEmail=()=>db.outbox.create({data:{
      tenantId:company.id,kind:'EMAIL',createdAt:new Date(Date.now()+1),
      payload:{type:'EMPLOYEE_LOGIN',to:user.email,subject:'Private',text:'private text',tempPassword:'private-password'},
    }});
    const unconsented=await makeEmail();
    await db.$transaction(tx=>markEmailDelivered(tx,unconsented,unconsented.payload as Record<string,unknown>));
    assert.equal(await db.outbox.count({where:{kind:noticeKind}}),0);
    await whatsappEmailPreference(db,ctx,'PUT',{enabled:true,consent:true,phone:'+919000000001'});
    const email=await makeEmail();
    for(let i=0;i<2;i++)await db.$transaction(tx=>markEmailDelivered(tx,email,email.payload as Record<string,unknown>));
    const notices=await db.outbox.findMany({where:{kind:noticeKind}});
    assert.equal(notices.length,1);
    assert.doesNotMatch(JSON.stringify(notices[0].payload),/private|employee@example\.test|9000000001/);
    const sent:unknown[]=[];
    const whatsapp=new WhatsApp(db);
    whatsapp.sendEmailNotice=async (phone,template)=>{sent.push({phone,template});return true;};
    await deliverWhatsAppEmailNotice(db,notices[0].id,whatsapp);
    await deliverWhatsAppEmailNotice(db,notices[0].id,whatsapp);
    assert.deepEqual(sent,[{phone:'+919000000001',template:{name:'tcw_hr_account_email_notice',language:'en'}}]);
    const queuedThenRevoked=await makeEmail();
    await db.$transaction(tx=>markEmailDelivered(tx,queuedThenRevoked,queuedThenRevoked.payload as Record<string,unknown>));
    const revoked=await db.outbox.findFirstOrThrow({where:{kind:noticeKind,sentAt:null}});
    await whatsappEmailPreference(db,ctx,'PUT',{enabled:false});
    await deliverWhatsAppEmailNotice(db,revoked.id,whatsapp);
    assert.equal(sent.length,1);
  }finally{
    if(saved===undefined)delete process.env.WHATSAPP_EMAIL_NOTICE_TEMPLATE;
    else process.env.WHATSAPP_EMAIL_NOTICE_TEMPLATE=saved;
    await close();
  }
});
