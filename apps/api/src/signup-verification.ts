import {assertSignupContactAvailability} from './contact-availability';
import {createHmac,randomInt,randomUUID} from 'node:crypto';
import {BadRequestException,ForbiddenException,HttpException,ServiceUnavailableException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {safeEqual} from '../../../packages/auth';
import type {Database} from '../../../packages/database';
import {sendEmail} from '../../../packages/email';
import {trackedOtpEmail} from './email-delivery-metrics';
import {WhatsApp} from './whatsapp';

const expiryMinutes=10;
const maxAttempts=5;
export const signupEmail=z.string().trim().toLowerCase().max(200).pipe(z.email('Enter a valid email address.'));
export const signupPhone=z.string().trim().max(30).transform(value=>value.replace(/[ ()-]/g,''))
  .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/,'Enter your mobile number with its country code.'));
const challenge=z.object({ownerEmail:signupEmail,phone:signupPhone,allowWhatsAppCode:z.literal(true)}).strict();
export const signupCodes=z.object({
  id:z.uuid(),
  emailCode:z.string().regex(/^\d{6}$/),
  whatsappCode:z.string().regex(/^\d{6}$/),
}).strict();

export function verificationHash(value:string){
  const key=process.env.CONFIG_ENCRYPTION_KEY?.trim();
  if(!key||key.length<32)throw new ServiceUnavailableException('Contact verification is unavailable.');
  return createHmac('sha256',key).update('tcw-signup-verification:').update(value).digest('hex');
}

export function signupVerificationStatus(){
  return {required:process.env.NODE_ENV==='production'||!!process.env.SIGNUP_WHATSAPP_OTP_TEMPLATE?.trim()};
}

export function otpTemplate(){
  const name=process.env.SIGNUP_WHATSAPP_OTP_TEMPLATE?.trim();
  const language=process.env.SIGNUP_WHATSAPP_OTP_LANGUAGE?.trim()||'en';
  if(!name||!/^[a-z0-9_]{1,100}$/.test(name)||!/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language))
    throw new ServiceUnavailableException('WhatsApp verification is unavailable.');
  return {name,language};
}

export const verificationCode=()=>String(randomInt(0,1_000_000)).padStart(6,'0');
const hash=verificationHash,code=verificationCode;
const contactHash=(channel:string,destination:string,accountId?:string)=>hash(accountId?`role-onboarding:${accountId}:${channel}:${destination}`:`${channel}:${destination}`);

export class SignupVerification {
  constructor(private db:Database,private whatsapp=new WhatsApp(db),private email=sendEmail){}

  async issue(body:unknown,ip:string){
    if(process.env.PUBLIC_SIGNUP_ENABLED==='false')throw new ForbiddenException('Public signup is currently disabled.');
    const {ownerEmail,phone}=challenge.parse(body);
    await this.db.$transaction(tx=>assertSignupContactAvailability(tx,ownerEmail,phone));
    return this.deliver(ownerEmail,phone,ip);
  }

  async issueForAccount(accountId:string,email:string,phone:string,ip:string,resend:boolean){
    return this.deliver(email,phone,ip,accountId,resend);
  }

  private async deliver(ownerEmail:string,phone:string,ip:string,accountId?:string,resend=false){
    const template=otpTemplate();
    const emailHash=contactHash('email',ownerEmail,accountId),phoneHash=contactHash('phone',phone,accountId),sourceHash=hash('source:'+ip);
    const id=randomUUID(),emailCode=code();
    let whatsappCode=code();
    while(whatsappCode===emailCode)whatsappCode=code();

    const active=await this.db.$transaction(async tx=>{
      for(const key of [emailHash,phoneHash,sourceHash].sort())
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      const now=new Date(),hourAgo=new Date(+now-60*60000),minuteAgo=new Date(+now-60000);
      if(accountId&&!resend){
        const pending=await tx.signupVerification.findFirst({
          where:{emailHash,phoneHash,readyAt:{not:null},consumedAt:null,expiresAt:{gt:now},attempts:{lt:maxAttempts}},
          orderBy:{createdAt:'desc'},select:{id:true,expiresAt:true,createdAt:true},
        });
        if(pending)return {id:pending.id,expiresInMinutes:Math.ceil((+pending.expiresAt-+now)/60000),resendAfterSeconds:Math.max(0,Math.ceil((+pending.createdAt+60000-+now)/1000))};
      }
      const [emailRequests,phoneRequests,sourceRequests,recent]=await Promise.all([
        tx.signupVerification.count({where:{emailHash,createdAt:{gt:hourAgo}}}),
        tx.signupVerification.count({where:{phoneHash,createdAt:{gt:hourAgo}}}),
        tx.signupVerification.count({where:{sourceHash,createdAt:{gt:hourAgo}}}),
        tx.signupVerification.findFirst({where:{emailHash,phoneHash,createdAt:{gt:minuteAgo}},select:{id:true}}),
      ]);
      if(recent||emailRequests>=4||phoneRequests>=4||sourceRequests>=100)
        throw new HttpException('Please wait before requesting another pair of codes.',429);
      await tx.signupVerification.deleteMany({where:{createdAt:{lt:new Date(+now-24*60*60000)}}});
      await tx.signupVerification.create({data:{
        id,emailHash,phoneHash,sourceHash,emailCodeHash:hash(id+':email:'+emailCode),
        phoneCodeHash:hash(id+':whatsapp:'+whatsappCode),expiresAt:new Date(+now+expiryMinutes*60000),
      }});
      return null;
    });
    if(active)return active;

    const [email,whatsapp]=await Promise.allSettled([
      trackedOtpEmail(this.db,()=>this.email({type:accountId?'ROLE_CONTACT_VERIFICATION':'SIGNUP_VERIFICATION',to:ownerEmail,subject:'Verify your email for TCW HR Software',code:emailCode,
        expiresInMinutes:expiryMinutes,text:`Your TCW HR Software verification code is ${emailCode}. It expires in ${expiryMinutes} minutes. Do not share it. If you did not request this code, ignore this email.`},'tcw-signup/'+id)),
      this.whatsapp.sendSignupCode(phone,template,whatsappCode),
    ]);
    if(email.status!=='fulfilled'||whatsapp.status!=='fulfilled'||!whatsapp.value)
      throw new ServiceUnavailableException('We could not send both verification codes. Check your email and WhatsApp number, then request new codes in one minute.');
    await this.db.$transaction(async tx=>{
      const now=new Date();
      await tx.signupVerification.update({where:{id},data:{readyAt:now}});
      await tx.signupVerification.updateMany({
        where:{id:{not:id},emailHash,phoneHash,consumedAt:null,expiresAt:{gt:now},createdAt:{lt:new Date(+now-30000)}},
        data:{expiresAt:now},
      });
    });
    return {id,expiresInMinutes:expiryMinutes,resendAfterSeconds:60};
  }

  async verify(input:z.infer<typeof signupCodes>,email:string,phone:string,accountId?:string){
    const matches=await this.db.$transaction(async tx=>{
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.id}, 0))`;
      const row=await tx.signupVerification.findUnique({where:{id:input.id}});
      if(!row||!row.readyAt||row.consumedAt||row.expiresAt<=new Date()||row.attempts>=maxAttempts
        ||!safeEqual(row.emailHash,contactHash('email',email,accountId))||!safeEqual(row.phoneHash,contactHash('phone',phone,accountId)))return null;
      const emailMatches=safeEqual(row.emailCodeHash,hash(row.id+':email:'+input.emailCode));
      const whatsappMatches=safeEqual(row.phoneCodeHash,hash(row.id+':whatsapp:'+input.whatsappCode));
      if(!emailMatches||!whatsappMatches)await tx.signupVerification.update({where:{id:row.id},data:{attempts:{increment:1}}});
      return {emailMatches,whatsappMatches};
    });
    if(!matches)throw new BadRequestException('Verification expired, was already used, or reached its attempt limit. Request new codes.');
    if(!matches.emailMatches&&!matches.whatsappMatches)throw new BadRequestException('The email and WhatsApp codes are incorrect.');
    if(!matches.emailMatches)throw new BadRequestException('The email verification code is incorrect.');
    if(!matches.whatsappMatches)throw new BadRequestException('The WhatsApp verification code is incorrect.');
    return input.id;
  }

  async consume(tx:Prisma.TransactionClient,id:string){
    const selected=await tx.signupVerification.updateMany({
      where:{id,readyAt:{not:null},consumedAt:null,expiresAt:{gt:new Date()},attempts:{lt:maxAttempts}},
      data:{consumedAt:new Date()},
    });
    if(selected.count!==1)throw new BadRequestException('Verification expired or was already used. Request new codes.');
  }
}
