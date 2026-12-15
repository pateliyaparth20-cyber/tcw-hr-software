import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { digest } from '../../../packages/auth';
import type { Database } from '../../../packages/database';
import { sendEmail } from '../../../packages/email';

export const SIGNUP_ADMIN_NOTICE='SIGNUP_ADMIN_NOTICE';
const email=z.email().max(254);
const phone=z.string().regex(/^\+[1-9]\d{7,14}$/);
const metadata=z.object({ownerId:z.uuid(),adminId:z.uuid(),recipientHash:z.string().regex(/^[a-f0-9]{64}$/),contactHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
type Contacts={ownerName:string;companyName:string;ownerEmail:string;ownerPhone:string};
const fingerprint=(contact:Contacts)=>digest(JSON.stringify([contact.ownerName,contact.companyName,contact.ownerEmail,contact.ownerPhone]));
const singleLine=(value:string)=>value.replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g,' ').trim();

function configuration(){
  // Resend preserves outbox idempotency if delivery succeeded before the job could record it.
  if(!process.env.RESEND_API_KEY?.trim())return null;
  const adminId=z.uuid().safeParse(process.env.SIGNUP_NOTICE_SUPER_ADMIN_ID?.trim());
  const to=email.safeParse(process.env.SIGNUP_NOTICE_SUPER_ADMIN_EMAIL?.trim().toLowerCase());
  return adminId.success&&to.success?{adminId:adminId.data,to:to.data}:null;
}

async function authorizedRecipient(tx:Prisma.TransactionClient,config:{adminId:string;to:string}){
  const row=await tx.user.findFirst({where:{id:config.adminId,tenantId:null,active:true,role:{code:'SUPER_ADMIN',scope:'PLATFORM'}},select:{email:true}});
  return row?.email.toLowerCase()===config.to;
}

export async function queueVerifiedSignupAdminNotice(tx:Prisma.TransactionClient,tenantId:string,ownerId:string,contacts:Contacts){
  const config=configuration();
  if(!config||!await authorizedRecipient(tx,config))return false;
  await tx.outbox.create({data:{tenantId,kind:SIGNUP_ADMIN_NOTICE,payload:{
    ownerId,adminId:config.adminId,recipientHash:digest(config.to),contactHash:fingerprint(contacts),
  }}});
  return true;
}

export async function deliverSignupAdminNotice(db:Database,id:string,deliver=sendEmail){
  return db.$transaction(async tx=>{
    const [lock]=await tx.$queryRaw<{locked:boolean}[]>`SELECT pg_try_advisory_xact_lock(hashtextextended(${id}, 0)) AS locked`;
    if(!lock?.locked)return;
    const row=await tx.outbox.findUnique({where:{id}});
    if(!row||row.kind!==SIGNUP_ADMIN_NOTICE||row.sentAt||row.attempts>=5)return;
    const skip=async()=>{await tx.outbox.update({where:{id},data:{attempts:5,error:'Signup notice expired or eligibility changed before delivery.'}});};
    const config=configuration(), saved=metadata.safeParse(row.payload);
    if(!row.tenantId||!saved.success||!config||saved.data.adminId!==config.adminId||saved.data.recipientHash!==digest(config.to)||Date.now()-row.createdAt.getTime()>=23*60*60*1000)return skip();
    // Lock both account rows during the final authorization and provider decision.
    await tx.$queryRaw`SELECT id FROM users WHERE id IN (${config.adminId}::uuid,${saved.data.ownerId}::uuid) ORDER BY id FOR UPDATE`;
    if(!await authorizedRecipient(tx,config))return skip();
    const [owner,company]=await Promise.all([
      tx.user.findFirst({where:{id:saved.data.ownerId,tenantId:row.tenantId,active:true},select:{name:true,email:true,verifiedEmail:true,registeredMobile:true}}),
      tx.tenant.findUnique({where:{id:row.tenantId},select:{name:true,status:true,profile:true}}),
    ]);
    const profile=company?.profile as {signupSource?:unknown;signupContactsVerifiedAt?:unknown}|null|undefined;
    if(!owner||!company||company.status==='ARCHIVED'||profile?.signupSource!=='SELF_SERVICE'||typeof profile.signupContactsVerifiedAt!=='string'||owner.verifiedEmail!==owner.email||!email.safeParse(owner.email).success||!owner.registeredMobile||!phone.safeParse(owner.registeredMobile).success)return skip();
    const verified={ownerName:owner.name,companyName:company.name,ownerEmail:owner.email,ownerPhone:owner.registeredMobile};
    if(fingerprint(verified)!==saved.data.contactHash)return skip();
    const fields={...verified,ownerName:singleLine(verified.ownerName),companyName:singleLine(verified.companyName)};
    try{
      await deliver({type:SIGNUP_ADMIN_NOTICE,to:config.to,subject:'New TCW HR Workspace Signup',...fields,
        text:`A new owner created a TCW HR Software workspace with verified contact details.\n\nCompany: ${fields.companyName}\nOwner: ${fields.ownerName}\nVerified Email: ${fields.ownerEmail}\nVerified Phone: ${fields.ownerPhone}`,
      },`tcw-outbox/${row.id}`);
    }catch{
      await tx.outbox.update({where:{id},data:{attempts:{increment:1},error:'Signup notification email was not accepted or timed out.'}});
      return 'retry' as const;
    }
    await tx.outbox.update({where:{id},data:{sentAt:new Date(),error:null}});
    return 'sent' as const;
  },{maxWait:5000,timeout:30000});
}
