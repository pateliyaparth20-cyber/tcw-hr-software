import {ForbiddenException} from '@nestjs/common';
import type {Outbox, Prisma} from '@prisma/client';
import {z} from 'zod';
import {digest} from '../../../packages/auth';
import type {Database} from '../../../packages/database';
import {redactDeliveredCredential} from '../../../packages/email';
import {type Context} from './context';
import {WhatsApp} from './whatsapp';
import {usesVerifiedProfileContacts} from './profile-contact';

const preference = z.discriminatedUnion('enabled',[
  z.object({enabled:z.literal(false)}).strict(),
  z.object({enabled:z.literal(true),consent:z.literal(true),phone:z.string().trim().regex(/^\+[1-9]\d{7,14}$/,'Enter your WhatsApp number with a country code, for example +919876543210.').optional()}).strict(),
]);
const emailAddress=z.email();
const noticePayload=z.object({userId:z.uuid(),emailHash:z.string(),consentAt:z.string(),expiresAt:z.string(),purpose:z.literal('signup-welcome').optional()}).strict();
const notificationKind='WHATSAPP_EMAIL_NOTICE';

function template(purpose?:'signup-welcome'){
  const name=(purpose?process.env.WHATSAPP_SIGNUP_WELCOME_TEMPLATE:process.env.WHATSAPP_EMAIL_NOTICE_TEMPLATE)?.trim();
  const language=(purpose?process.env.WHATSAPP_SIGNUP_WELCOME_LANGUAGE:process.env.WHATSAPP_EMAIL_NOTICE_LANGUAGE)?.trim()||'en';
  if(!name||!/^[a-z0-9_]{1,100}$/.test(name)||!/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language))return null;
  return {name,language};
}

export async function queueSignupWhatsAppWelcome(tx:Prisma.TransactionClient,user:{id:string;tenantId:string|null;email:string;registeredMobile:string|null;whatsappNotificationPhone:string|null;whatsappNotificationConsentAt:Date|null}){
  const consent=user.whatsappNotificationConsentAt;
  if(!template('signup-welcome')||!user.registeredMobile||user.registeredMobile!==user.whatsappNotificationPhone||!consent)return false;
  await tx.outbox.create({data:{tenantId:user.tenantId,kind:notificationKind,payload:{
    purpose:'signup-welcome',userId:user.id,emailHash:digest(user.email.toLowerCase()),consentAt:consent.toISOString(),
    expiresAt:new Date(Date.now()+23*60*60000).toISOString(),
  }}});
  return true;
}

export async function whatsappEmailPreference(db:Database,ctx:Context,method:'GET'|'PUT',body?:unknown){
  if(ctx.session.proxyParentSessionId)throw new ForbiddenException('Sign in directly to change WhatsApp preferences.');
  const select={registeredMobile:true,whatsappNotificationPhone:true,whatsappNotificationConsentAt:true} as const;
  const user=await db.user.findUniqueOrThrow({where:{id:ctx.user.id},select});
  const useRegisteredMobile=usesVerifiedProfileContacts(ctx.user.role?.code);
  const registeredMobile=user.registeredMobile;
  const enabled=!!(user.whatsappNotificationPhone&&user.whatsappNotificationConsentAt&&(!useRegisteredMobile||user.whatsappNotificationPhone===registeredMobile));
  if(method==='GET')return {
    enabled,lastFour:enabled?user.whatsappNotificationPhone?.slice(-4):null,
    useRegisteredMobile,registeredLastFour:registeredMobile?.slice(-4)??null,
  };
  const input=preference.parse(body);
  const phone=input.enabled?(useRegisteredMobile?registeredMobile:input.phone):null;
  if(input.enabled&&!phone)throw new ForbiddenException(useRegisteredMobile?'Verify your mobile number in My profile first.':'Enter a WhatsApp number with its country code.');
  if(phone&&enabled&&user.whatsappNotificationPhone===phone)return {enabled:true,lastFour:phone.slice(-4)};
  await db.user.update({where:{id:ctx.user.id},data:{
    whatsappNotificationPhone:phone,
    whatsappNotificationConsentAt:input.enabled?new Date():null,
  }});
  return {enabled:input.enabled,lastFour:phone?.slice(-4)??null};
}

export async function emailDeliveryExpired(db:Prisma.TransactionClient,row:Outbox,payload:Record<string,any>){
  if(Date.now()-row.createdAt.getTime()>23*60*60*1000)return true;
  if(payload.type!=='PASSWORD_RESET')return false;
  let token:string|null;
  try{token=new URL(String(payload.resetUrl)).searchParams.get('token');}catch{return true;}
  const reset=token?await db.passwordReset.findUnique({where:{tokenHash:digest(token)}}):null;
  return !reset||!!reset.usedAt||reset.expiresAt<=new Date();
}

// Queue one private, content-free notice only after email delivery was accepted.
export async function markEmailDelivered(tx:Prisma.TransactionClient,row:Outbox,payload:Record<string,any>){
  const delivered=await tx.outbox.updateMany({where:{id:row.id,sentAt:null},data:{
    sentAt:new Date(),error:null,payload:redactDeliveredCredential(payload),
  }});
  const to=emailAddress.safeParse(payload.to);
  if(!delivered.count||!to.success||!template()||(['TRIAL_CREDENTIALS','SIGNUP_ACCOUNT_READY'].includes(payload.type)&&payload.whatsappWelcomeQueued===true))return;
  const email=to.data.toLowerCase();
  const users=await tx.user.findMany({
    where:{tenantId:row.tenantId,email:{equals:email,mode:'insensitive'},active:true},
    select:{id:true,registeredMobile:true,role:{select:{code:true}},whatsappNotificationPhone:true,whatsappNotificationConsentAt:true},take:2,
  });
  const [user]=users;
  if(users.length!==1||!user.whatsappNotificationPhone||!user.whatsappNotificationConsentAt||user.whatsappNotificationConsentAt>row.createdAt)return;
  if(usesVerifiedProfileContacts(user.role.code)&&user.whatsappNotificationPhone!==user.registeredMobile)return;
  const expiresAt=new Date(+row.createdAt+(payload.type==='PASSWORD_RESET'?10*60000:23*60*60000));
  if(expiresAt<=new Date())return;
  await tx.outbox.create({data:{tenantId:row.tenantId,kind:notificationKind,payload:{
    userId:user.id,emailHash:digest(email),consentAt:user.whatsappNotificationConsentAt.toISOString(),expiresAt:expiresAt.toISOString(),
  }}});
}

export async function deliverWhatsAppEmailNotice(db:Database,id:string,whatsapp=new WhatsApp(db)){
  const delivery=await db.$transaction(async tx=>{
    const claimed=await tx.outbox.updateMany({where:{id,kind:notificationKind,sentAt:null,attempts:0},data:{
      attempts:5,error:'WhatsApp delivery not confirmed. Check provider before retrying.',
    }});
    if(!claimed.count)return null;
    const row=await tx.outbox.findUniqueOrThrow({where:{id}});
    const notice=noticePayload.safeParse(row.payload);
    const config=notice.success?template(notice.data.purpose):null;
    if(config&&notice.success&&Date.parse(notice.data.expiresAt)>Date.now()){
      const user=await tx.user.findFirst({where:{id:notice.data.userId,tenantId:row.tenantId,active:true},
        select:{email:true,registeredMobile:true,role:{select:{code:true}},whatsappNotificationPhone:true,whatsappNotificationConsentAt:true}});
      if(user?.whatsappNotificationPhone&&(!usesVerifiedProfileContacts(user.role.code)||user.whatsappNotificationPhone===user.registeredMobile)&&user.whatsappNotificationConsentAt?.toISOString()===notice.data.consentAt&&digest(user.email.toLowerCase())===notice.data.emailHash)
        return {to:user.whatsappNotificationPhone,config,kind:notice.data.purpose?'WELCOME' as const:'NOTICE' as const};
    }
    await tx.outbox.update({where:{id},data:{error:'WhatsApp notification skipped: no current consent, expired notice, or no configured template.'}});
    return null;
  });
  if(!delivery)return;
  // A timeout can occur after Meta accepts the request. Never automatically resend
  // the same notice when the result of a send is uncertain.
  try{
    const accepted=await whatsapp.sendEmailNotice(delivery.to,delivery.config,delivery.kind);
    await db.outbox.update({where:{id},data:accepted
      ?{sentAt:new Date(),error:null}
      :{error:'Meta did not confirm the WhatsApp notification.'}});
  }catch{
    console.error(JSON.stringify({event:'whatsapp_email_notice_unconfirmed'}));
  }
}
