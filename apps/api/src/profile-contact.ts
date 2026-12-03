import {randomUUID} from 'node:crypto';
import {BadRequestException,ConflictException,ForbiddenException,HttpException,ServiceUnavailableException} from '@nestjs/common';
import {Prisma} from '@prisma/client';
import {z} from 'zod';
import {safeEqual,verifyPassword} from '../../../packages/auth';
import type {Database} from '../../../packages/database';
import {sendEmail} from '../../../packages/email';
import type {Context} from './context';
import {otpTemplate,signupEmail,signupPhone,verificationCode,verificationHash} from './signup-verification';
import {WhatsApp} from './whatsapp';

const contact=z.discriminatedUnion('channel',[
  z.object({channel:z.literal('email'),destination:signupEmail}),
  z.object({channel:z.literal('whatsapp'),destination:signupPhone}),
]);
const request=contact.and(z.object({currentPassword:z.string().min(1).max(128)}));
const confirmation=contact.and(z.object({id:z.uuid(),code:z.string().regex(/^\d{6}$/,'Enter the six-digit verification code.')}));
const minute=60000,expiryMinutes=10,maxAttempts=5;
type Contact=z.infer<typeof contact>;
type CurrentContact={id:string;email:string;registeredMobile:string|null;passwordHash:string};

export function usesVerifiedProfileContacts(role:string){
  return ['HR_ADMIN','HR_EXECUTIVE','COMPANY_OWNER'].includes(role);
}

function binding(user:CurrentContact,input:Contact){
  const previous=input.channel==='email'?user.email:user.registeredMobile;
  return verificationHash(JSON.stringify(['profile',user.id,input.channel,input.destination,previous,user.passwordHash]));
}

async function assertAvailable(tx:Prisma.TransactionClient,ctx:Context,input:Contact){
  if(input.channel!=='email')return;
  const emailLock=`profile-email:${ctx.tenantId}:${input.destination}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${emailLock}, 0))`;
  const duplicate=await tx.user.findFirst({where:{tenantId:ctx.tenantId,email:{equals:input.destination,mode:'insensitive'},id:{not:ctx.user.id}},select:{id:true}});
  if(duplicate)throw new ConflictException('Another account already uses this email address.');
}

export class ProfileContacts {
  constructor(private db:Database,private whatsapp=new WhatsApp(db),private email=sendEmail){}

  private requireAccess(ctx:Context){
    if(!ctx.tenantId||ctx.session.proxyParentSessionId||!usesVerifiedProfileContacts(ctx.user.role.code))
      throw new ForbiddenException('Sign in to your HR account to verify your contacts.');
  }

  async issue(ctx:Context,body:unknown){
    this.requireAccess(ctx);
    const input=request.parse(body);
    const user=await this.db.user.findUniqueOrThrow({where:{id:ctx.user.id}});
    const id=randomUUID(),secret=verificationCode(),lock=`profile-contact:${user.id}:${input.channel}`;
    const allowed=await this.db.$transaction(async tx=>{
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
      const now=new Date(),recent=await tx.contactVerification.findMany({
        where:{userId:user.id,channel:input.channel,createdAt:{gt:new Date(+now-60*minute)}},
        select:{createdAt:true},take:4,orderBy:{createdAt:'desc'},
      });
      if(recent.length>=4||recent[0]&&+now-+recent[0].createdAt<minute)
        throw new HttpException('Wait before requesting another code.',429);
      // Record requests before checking the password to cap password guesses as well as sends.
      await tx.contactVerification.deleteMany({where:{userId:user.id,createdAt:{lt:new Date(+now-24*60*minute)}}});
      await tx.contactVerification.create({data:{id,userId:user.id,channel:input.channel,bindingHash:binding(user,input),
        codeHash:verificationHash(`profile:${id}:${secret}`),expiresAt:new Date(+now+expiryMinutes*minute)}});
      return verifyPassword(input.currentPassword,user.passwordHash);
    });
    if(!allowed)throw new BadRequestException('Current password is incorrect.');
    await this.db.$transaction(tx=>assertAvailable(tx,ctx,input));
    const template=input.channel==='whatsapp'?otpTemplate():null;
    try{
      if(template){
        if(!await this.whatsapp.sendSignupCode(input.destination,template,secret))throw new Error('Message not accepted');
      }else{
        await this.email({type:'CONTACT_VERIFICATION',to:input.destination,subject:'Verify your TCW HR Software email address',
          code:secret,expiresInMinutes:expiryMinutes,text:`Your TCW HR Software email verification code is ${secret}. It expires in 10 minutes. Do not share it.`},'tcw-profile-contact/'+id);
      }
    }catch{
      throw new ServiceUnavailableException(input.channel==='email'?'Could not send an email code. Check the email address and try again.':'Could not send a WhatsApp code. Check the number and try again.');
    }
    await this.db.$transaction(async tx=>{
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
      const ready=await tx.contactVerification.update({where:{id},data:{readyAt:new Date()}});
      await tx.contactVerification.updateMany({where:{userId:user.id,channel:input.channel,createdAt:{lt:ready.createdAt},consumedAt:null,expiresAt:{gt:new Date()}},data:{expiresAt:new Date()}});
    });
    return {id,expiresInMinutes:expiryMinutes};
  }

  async confirm(ctx:Context,body:unknown){
    this.requireAccess(ctx);
    const input=confirmation.parse(body);
    const lock=`profile-contact:${ctx.user.id}:${input.channel}`;
    const result=await this.db.$transaction(async tx=>{
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
      const recoveryLock=`password-recovery-user:${ctx.user.id}`;
      if(input.channel==='email')await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${recoveryLock}, 0))`;
      const current=await tx.user.findUniqueOrThrow({where:{id:ctx.user.id},include:{role:true}});
      const row=await tx.contactVerification.findFirst({where:{id:input.id,userId:current.id,channel:input.channel}});
      const now=new Date();
      if(!current.active||current.tenantId!==ctx.tenantId||!usesVerifiedProfileContacts(current.role.code)||!row?.readyAt||row.consumedAt||row.expiresAt<=now||row.attempts>=maxAttempts||!safeEqual(row.bindingHash,binding(current,input)))return 'expired';
      if(!safeEqual(row.codeHash,verificationHash(`profile:${row.id}:${input.code}`))){
        await tx.contactVerification.update({where:{id:row.id},data:{attempts:{increment:1}}});
        return 'wrong';
      }
      await assertAvailable(tx,ctx,input);
      const data=input.channel==='email'?{email:input.destination,verifiedEmail:input.destination}:{registeredMobile:input.destination,
        ...(current.whatsappNotificationConsentAt?{whatsappNotificationPhone:input.destination,whatsappNotificationConsentAt:now}:{})};
      const saved=await tx.user.updateMany({where:{id:current.id,active:true,email:current.email,passwordHash:current.passwordHash,registeredMobile:current.registeredMobile},data});
      if(!saved.count)return 'expired';
      if(input.channel==='email'&&current.email!==input.destination)await tx.passwordReset.deleteMany({where:{userId:current.id}});
      await tx.contactVerification.update({where:{id:row.id},data:{consumedAt:now}});
      await tx.auditLog.create({data:{tenantId:ctx.tenantId,actorId:current.id,entity:'users',entityId:current.id,action:'PROFILE_CONTACT_VERIFIED',after:{channel:input.channel},ip:ctx.ip}});
      return 'verified';
    }).catch(error=>{
      if(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==='P2002')throw new ConflictException('Another account already uses this email address.');
      throw error;
    });
    if(result==='expired')throw new BadRequestException('The code expired or is no longer valid. Request a new code.');
    if(result==='wrong')throw new BadRequestException('The verification code is incorrect.');
    return {verified:true};
  }
}
