import assert from 'node:assert/strict';
import test from 'node:test';
import type {Request,Response as ExpressResponse} from 'express';
import {embeddedDatabase} from '../helpers/database';
import {AuthService} from '../../apps/api/src/auth';
import {SignupVerification} from '../../apps/api/src/signup-verification';
import {WhatsApp} from '../../apps/api/src/whatsapp';
import {deliverSignupAdminNotice,SIGNUP_ADMIN_NOTICE} from '../../apps/api/src/signup-admin-notice';
import {buildEmailHtml} from '../../packages/email';

test('verified signup safely alerts only the opted-in active platform administrator',async()=>{
  const {db,close}=await embeddedDatabase();
  const env=['SIGNUP_WHATSAPP_OTP_TEMPLATE','CONFIG_ENCRYPTION_KEY','PUBLIC_SIGNUP_ENABLED','RESEND_API_KEY','SIGNUP_NOTICE_SUPER_ADMIN_ID','SIGNUP_NOTICE_SUPER_ADMIN_EMAIL'] as const;
  const before=env.map(key=>process.env[key]);
  const fakeEmail='admin@example.test';
  process.env.SIGNUP_WHATSAPP_OTP_TEMPLATE='tcw_hr_signup_verification';
  process.env.CONFIG_ENCRYPTION_KEY='synthetic-test-config-encryption-key-not-production';
  process.env.RESEND_API_KEY='synthetic-provider-credential';
  process.env.PUBLIC_SIGNUP_ENABLED='true';
  delete process.env.SIGNUP_NOTICE_SUPER_ADMIN_ID;
  delete process.env.SIGNUP_NOTICE_SUPER_ADMIN_EMAIL;
  try{
    const hr=await db.role.create({data:{code:'HR_ADMIN',name:'HR Admin',scope:'TENANT',permissions:[]}});
    const platform=await db.role.create({data:{code:'SUPER_ADMIN',name:'Super Admin',scope:'PLATFORM',permissions:[]}});
    const admin=await db.user.create({data:{email:fakeEmail,name:'Platform Admin',passwordHash:'fixture',roleId:platform.id}});
    const whatsapp=new WhatsApp(db);
    let mail:Record<string,unknown>|undefined;
    let whatsappCode:string|undefined;
    whatsapp.sendSignupCode=async (_recipient,_template,code)=>{whatsappCode=code;return true;};
    const verification=new SignupVerification(db,whatsapp,async payload=>{mail=payload;});
    const auth=new AuthService(db,verification);
    const request=(number:number)=>({ip:'192.0.2.'+number,headers:{}}) as Request;
    const res={cookie(){},clearCookie(){}} as unknown as ExpressResponse;
    const input=(number:number)=>({
      companyName:'Example <Corp>',ownerName:'A & B Owner',ownerEmail:`owner${number}@example.test`,phone:`+9190000000${String(number).padStart(2,'0')}`,
      acceptTerms:true,contactConsent:true,password:'Fixture-test-secret1!',
    });
    async function verified(number:number){
      const signup=input(number), req=request(number);
      const verificationResult=await verification.issue({ownerEmail:signup.ownerEmail,phone:signup.phone,allowWhatsAppCode:true},req.ip!);
      return {signup,req,codes:{id:verificationResult.id,emailCode:String(mail?.code),whatsappCode:whatsappCode!}};
    }
    async function create(number:number){
      const {signup,req,codes}=await verified(number);
      return auth.signup({...signup,verification:codes},req,res);
    }
    await assert.rejects(auth.signup(input(1),request(1),res),/Verify your email and WhatsApp number/);
    await create(2);
    assert.equal(await db.outbox.count({where:{kind:SIGNUP_ADMIN_NOTICE}}),0);
    process.env.SIGNUP_NOTICE_SUPER_ADMIN_ID=admin.id;
    process.env.SIGNUP_NOTICE_SUPER_ADMIN_EMAIL='other@example.test';
    await create(3);
    assert.equal(await db.outbox.count({where:{kind:SIGNUP_ADMIN_NOTICE}}),0);
    process.env.SIGNUP_NOTICE_SUPER_ADMIN_EMAIL=fakeEmail;
    const {signup,req,codes}=await verified(4);
    await auth.signup({...signup,verification:codes},req,res);
    await assert.rejects(auth.signup({...signup,verification:codes},req,res),/already used|wait a moment/);
    const row=await db.outbox.findFirstOrThrow({where:{kind:SIGNUP_ADMIN_NOTICE}});
    assert.equal(await db.outbox.count({where:{kind:SIGNUP_ADMIN_NOTICE}}),1);
    assert.deepEqual(Object.keys(row.payload as object).sort(),['adminId','contactHash','ownerId','recipientHash']);
    const payloads:{payload:any;key:string|undefined}[]=[];
    assert.equal(await deliverSignupAdminNotice(db,row.id,async (_payload,key)=>{assert.equal(key,`tcw-outbox/${row.id}`);throw new Error('fixture timeout');}),'retry');
    await deliverSignupAdminNotice(db,row.id,async (payload,key)=>{payloads.push({payload,key});});
    await deliverSignupAdminNotice(db,row.id,async ()=>assert.fail('Cannot resend completed job'));
    const [{payload,key}]=payloads;
    assert.equal(payloads.length,1);
    assert.equal(key,`tcw-outbox/${row.id}`);
    assert.equal(payload.to,fakeEmail);
    assert.equal(payload.ownerEmail,signup.ownerEmail);
    assert.equal(payload.ownerPhone,signup.phone);
    assert.equal(payload.ownerName,signup.ownerName);
    assert.equal(payload.companyName,signup.companyName);
    assert.deepEqual(Object.keys(payload).sort(),['companyName','ownerEmail','ownerName','ownerPhone','subject','text','to','type']);
    assert.match(buildEmailHtml(payload),/Example &lt;Corp&gt;/);
    assert.ok((await db.outbox.findUniqueOrThrow({where:{id:row.id}})).sentAt);
    await create(5);
    await db.user.update({where:{id:admin.id},data:{roleId:hr.id}});
    const stale=await db.outbox.findFirstOrThrow({where:{sentAt:null,kind:SIGNUP_ADMIN_NOTICE}});
    await deliverSignupAdminNotice(db,stale.id,async ()=>assert.fail('Role change must stop delivery'));
    const skipped=await db.outbox.findUniqueOrThrow({where:{id:stale.id}});
    assert.equal(skipped.sentAt,null);
    assert.equal(skipped.attempts,5);
  }finally{
    env.forEach((key,i)=>{const value=before[i];if(value===undefined)delete process.env[key];else process.env[key]=value;});
    await close();
  }
});
