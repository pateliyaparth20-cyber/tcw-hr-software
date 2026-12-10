import {ServiceUnavailableException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {digest} from '../../../packages/auth';
import type {Database} from '../../../packages/database';
import {sendEmail} from '../../../packages/email';
import {lockPayrollPeriod} from './payroll-lock';
import {eligiblePayslipRecipients,findPayslipAccounts,normalizePayslipEmail} from './payslip-email-readiness';

export const PAYSLIP_EMAIL_KIND='PAYSLIP_EMAIL';
const emailMetadata=z.object({runId:z.uuid(),month:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),lockedAt:z.iso.datetime(),employeeId:z.uuid(),userId:z.uuid(),emailHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();

export function payslipEmailDeliveryConfigured(){
  // Resend supplies the idempotency key needed if the process loses a delivery
  // receipt. SMTP is deliberately not used for this release path.
  return process.env.PAYSLIP_EMAILS_ENABLED==='true'&&process.env.EMAIL_OUTBOX_ENABLED==='true'&&!!process.env.RESEND_API_KEY?.trim();
}

export function assertPayslipEmailConfigured(){
  if(!payslipEmailDeliveryConfigured())throw new ServiceUnavailableException('Payslip email delivery is not enabled. Finalize without email or contact the software administrator.');
}

export async function queueFinalizedPayslipEmails(tx:Prisma.TransactionClient,tenantId:string,run:{id:string;month:string;lockedAt:Date|null;items:readonly {employeeId:string}[]}){
  if(!run.lockedAt||!run.items.length)return 0;
  assertPayslipEmailConfigured();
  const accounts=await findPayslipAccounts(tx,tenantId,run.items);
  const recipients=eligiblePayslipRecipients(run.items,accounts).recipients;
  if(!recipients.length)return 0;
  const queued=await tx.outbox.createMany({data:recipients.map(account=>({
    tenantId,kind:PAYSLIP_EMAIL_KIND,payload:{
      runId:run.id,month:run.month,lockedAt:run.lockedAt!.toISOString(),employeeId:account.employeeId,userId:account.id,emailHash:digest(account.email),
    },
  }))});
  return queued.count;
}

const employeePayslipUrl='https://employee.techcyberwarrior.in/payroll';
export function payslipMessage(email:string){
  return {type:PAYSLIP_EMAIL_KIND,to:email,subject:'Your payslip is ready',text:'A finalized payslip is available in your TCW Employee account. Sign in to view it securely: '+employeePayslipUrl,portalUrl:employeePayslipUrl};
}

export async function deliverFinalizedPayslipEmail(db:Database,outboxId:string,deliver=sendEmail){
  // A configuration pause must not consume attempts or accept a new provider.
  if(!payslipEmailDeliveryConfigured())return;
  const candidate=await db.outbox.findUnique({where:{id:outboxId}});
  if(!candidate?.tenantId||candidate.kind!==PAYSLIP_EMAIL_KIND||candidate.sentAt||candidate.attempts>=5)return;
  const metadata=emailMetadata.safeParse(candidate.payload);
  if(!metadata.success){
    await db.outbox.updateMany({where:{id:outboxId,kind:PAYSLIP_EMAIL_KIND,sentAt:null},data:{attempts:5,error:'Payslip delivery metadata is not valid.'}});
    return;
  }
  const expected=metadata.data,tenantId=candidate.tenantId;
  return db.$transaction(async tx=>{
    // The same period lock serializes finalization, reopening, and delivery.
    // The 20s provider timeout is smaller than this transaction timeout.
    await lockPayrollPeriod(tx,tenantId,expected.month);
    const row=await tx.outbox.findUnique({where:{id:outboxId}});
    if(!row||row.tenantId!==tenantId||row.kind!==PAYSLIP_EMAIL_KIND||row.sentAt||row.attempts>=5)return;
    const skip=async(reason:string)=>{await tx.outbox.update({where:{id:outboxId},data:{attempts:5,error:reason}});};
    if(Date.now()-row.createdAt.getTime()>23*60*60*1000)return skip('Payslip notification expired before delivery.');
    const run=await tx.payrollRun.findFirst({where:{id:expected.runId,tenantId,month:expected.month,status:'LOCKED',lockedAt:new Date(expected.lockedAt)},select:{id:true}});
    if(!run)return skip('Payroll was reopened or changed before delivery.');
    const item=await tx.payrollItem.findFirst({where:{tenantId,runId:run.id,employeeId:expected.employeeId},select:{employeeId:true}});
    if(!item)return skip('Payroll item no longer exists.');
    // Block a contact or account-owner change until after the send decision.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${expected.userId}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`;
    const accounts=await findPayslipAccounts(tx,tenantId,[item]);
    const [recipient]=eligiblePayslipRecipients([item],accounts).recipients;
    if(!recipient||recipient.id!==expected.userId||digest(recipient.email)!==expected.emailHash)return skip('Employee account or verified email changed before delivery.');
    const addresses=await tx.user.count({where:{tenantId,active:true,email:{equals:recipient.email,mode:'insensitive'}}});
    if(addresses!==1)return skip('The verified email is shared by multiple active accounts.');
    try{await deliver(payslipMessage(recipient.email),`tcw-outbox/${outboxId}`);}
    catch{
      await tx.outbox.update({where:{id:outboxId},data:{attempts:{increment:1},error:'Payslip email provider request failed or timed out.'}});
      return 'retry' as const;
    }
    await tx.outbox.update({where:{id:outboxId},data:{sentAt:new Date(),error:null}});
    return 'sent' as const;
  },{maxWait:5000,timeout:30000});
}
