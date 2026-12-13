import {randomUUID} from 'node:crypto';
import {ConflictException,ForbiddenException,ServiceUnavailableException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import type {Database} from '../../../packages/database';
import {restrictedRoles} from '../../../packages/permissions';
import {audit,requirePermission,tenant,type Context} from './context';

type Reader=Pick<Prisma.TransactionClient,'tenant'>;
const prefsSelect={status:true,payslipEmailEnabled:true,payslipEmailRevision:true} as const;
const changeSchema=z.object({enabled:z.boolean(),confirm:z.literal(true),expectedRevision:z.uuid().nullable()}).strict();
export function payslipEmailDeliveryConfigured(){
 const override=process.env.PAYSLIP_EMAILS_ENABLED;
 return (override===undefined||override.trim()==='true')&&Boolean(process.env.RESEND_API_KEY?.trim());
}

export function lockPayslipEmailSetting(tx:Prisma.TransactionClient,tenantId:string){
 return tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtext(${tenantId+':payslip-email-settings'}))) AS advisory_lock`;
}
function active(status?:string){return status==='ACTIVE'||status==='TRIAL';}
export async function companyPayslipEmailRevision(db:Reader,tenantId:string){
 if(!payslipEmailDeliveryConfigured())return null;
 const setting=await db.tenant.findUnique({where:{id:tenantId},select:prefsSelect});
 return active(setting?.status)&&setting?.payslipEmailEnabled?setting.payslipEmailRevision:null;
}
export async function requireCompanyPayslipEmail(tx:Prisma.TransactionClient,tenantId:string){
 await lockPayslipEmailSetting(tx,tenantId);
 const revision=await companyPayslipEmailRevision(tx,tenantId);
 if(!revision)throw new ServiceUnavailableException('Payslip email delivery is not enabled for this company. Finalize without email or ask a company administrator.');
 return revision;
}
function view(setting:{status:string;payslipEmailEnabled:boolean;payslipEmailRevision:string|null}){
 return {enabled:setting.payslipEmailEnabled,revision:setting.payslipEmailRevision,serviceReady:active(setting.status)&&payslipEmailDeliveryConfigured()};
}
export function requirePayslipEmailAdmin(ctx:Context){
 const tenantId=tenant(ctx);
 if(ctx.user.role.scope!=='TENANT'||restrictedRoles.has(ctx.user.role.code)||ctx.session.proxyParentSessionId)throw new ForbiddenException('Direct company administration is required.');
 requirePermission(ctx,'company','EDIT');requirePermission(ctx,'payroll','APPROVE');
 return tenantId;
}
export async function companyPayslipEmailSettings(db:Database,ctx:Context,method:'GET'|'PATCH',raw:unknown){
 const tenantId=requirePayslipEmailAdmin(ctx);
 if(method==='GET')return view(await db.tenant.findUniqueOrThrow({where:{id:tenantId},select:prefsSelect}));
 const change=changeSchema.parse(raw);
 return db.$transaction(async tx=>{
  await lockPayslipEmailSetting(tx,tenantId);
  const before=await tx.tenant.findUniqueOrThrow({where:{id:tenantId},select:prefsSelect});
  if(before.payslipEmailRevision!==change.expectedRevision)throw new ConflictException('Payslip email setting changed. Refresh and try again.');
  if(before.payslipEmailEnabled===change.enabled)return view(before);
  if(change.enabled&&(!active(before.status)||!payslipEmailDeliveryConfigured()))throw new ServiceUnavailableException('Payslip email service is not ready. The setting was not changed.');
  const after=await tx.tenant.update({where:{id:tenantId},data:{payslipEmailEnabled:change.enabled,payslipEmailRevision:randomUUID()},select:prefsSelect});
  await audit(tx,ctx,'PAYSLIP_EMAIL_SETTING_UPDATED','company',tenantId,{enabled:before.payslipEmailEnabled},{enabled:after.payslipEmailEnabled});
  return view(after);
 },{maxWait:5000,timeout:30000});
}
