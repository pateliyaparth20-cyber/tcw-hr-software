import test from 'node:test';
import assert from 'node:assert/strict';
import type {Request,Response as ExpressResponse} from 'express';
import {embeddedDatabase} from '../helpers/database';
import {AuthService} from '../../apps/api/src/auth';
import {SignupVerification} from '../../apps/api/src/signup-verification';
import {WhatsApp} from '../../apps/api/src/whatsapp';
import {buildEmailHtml} from '../../packages/email';

test('public signup requires two distinct, single-use codes bound to the original contact details',async()=>{
  const {db,close}=await embeddedDatabase();
  const previous={otp:process.env.SIGNUP_WHATSAPP_OTP_TEMPLATE,key:process.env.CONFIG_ENCRYPTION_KEY,signup:process.env.PUBLIC_SIGNUP_ENABLED};
  process.env.SIGNUP_WHATSAPP_OTP_TEMPLATE='tcw_hr_signup_verification';
  process.env.CONFIG_ENCRYPTION_KEY='synthetic-test-config-encryption-key-not-production';
  process.env.PUBLIC_SIGNUP_ENABLED='true';
  try{
    await db.role.create({data:{code:'HR_ADMIN',name:'HR Admin',scope:'TENANT',permissions:[]}});
    const whatsapp=new WhatsApp(db);
    let delivery:{recipient:string;template:{name:string;language:string};code:string}|undefined;
    whatsapp.sendSignupCode=async (recipient,template,code)=>{delivery={recipient,template,code};return true;};
    let mail:Record<string,unknown>|undefined;
    const verification=new SignupVerification(db,whatsapp,async payload=>{mail=payload;});
    const auth=new AuthService(db,verification);
    const req={ip:'192.0.2.42'} as Request,res={} as ExpressResponse;
    const signup={companyName:'Demo workspace',ownerName:'Trial Owner',ownerEmail:'owner@example.test',phone:'+919000000001',
      acceptTerms:true,contactConsent:true,whatsappConsent:true};
    await assert.rejects(auth.signup(signup,req,res),/Verify your email and WhatsApp number/);
    assert.equal(await db.tenant.count(),0);
    await assert.rejects(verification.issue({ownerEmail:signup.ownerEmail,phone:signup.phone,allowWhatsAppCode:false},req.ip!));
    const result=await verification.issue({ownerEmail:' OWNER@example.test ',phone:'+91 90000 00001',allowWhatsAppCode:true},req.ip!);
    assert.equal(result.expiresInMinutes,10);
    assert.equal(mail?.to,signup.ownerEmail);
    assert.equal(delivery?.recipient,signup.phone);
    assert.equal(delivery?.template.name,'tcw_hr_signup_verification');
    const emailCode=String(mail?.code),whatsappCode=String(delivery?.code);
    assert.match(emailCode,/^\d{6}$/);
    assert.match(whatsappCode,/^\d{6}$/);
    assert.notEqual(emailCode,whatsappCode);
    assert.match(buildEmailHtml(mail),/Verify your email address/);
    assert.equal(Object.hasOwn(result,'code'),false);
    const row=await db.signupVerification.findUniqueOrThrow({where:{id:result.id}});
    assert.notEqual(row.emailCodeHash,emailCode);
    assert.notEqual(row.phoneCodeHash,whatsappCode);
    const details={id:result.id,emailCode,whatsappCode};
    await assert.rejects(verification.issue({ownerEmail:signup.ownerEmail,phone:signup.phone,allowWhatsAppCode:true},req.ip!),/Please wait/);
    await assert.rejects(auth.signup({...signup,phone:'+919000000002',verification:details},req,res),/Verification expired/);
    await assert.rejects(auth.signup({...signup,verification:{...details,emailCode:whatsappCode}},req,res),/email verification code is incorrect/);
    await assert.rejects(auth.signup({...signup,verification:{...details,whatsappCode:emailCode}},req,res),/WhatsApp verification code is incorrect/);
    assert.equal(await db.tenant.count(),0);
    const created=await auth.signup({...signup,verification:details},req,res);
    assert.equal(created.email,signup.ownerEmail);
    assert.equal(await db.tenant.count(),1);
    assert.equal(await db.outbox.count({where:{kind:'EMAIL'}}),1);
    await assert.rejects(auth.signup({...signup,verification:details},req,res),/already used/);
    assert.equal(await db.tenant.count(),1);
  }finally{
    for(const [key,value] of Object.entries({SIGNUP_WHATSAPP_OTP_TEMPLATE:previous.otp,CONFIG_ENCRYPTION_KEY:previous.key,PUBLIC_SIGNUP_ENABLED:previous.signup}))
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    await close();
  }
});
