import {ConflictException,ForbiddenException,HttpException,HttpStatus,ServiceUnavailableException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {digest} from '../../../packages/auth';
import type {Database} from '../../../packages/database';
import {payslipTestPreview,submitPayslipTestEmail} from '../../../packages/email/payslip-probe';
import {type Context} from './context';
import {payslipEmailDeliveryConfigured,requirePayslipEmailAdmin} from './payslip-email-settings';

const event='PAYSLIP_TEST_EMAIL';
const resultEvent='PAYSLIP_TEST_EMAIL_RESULT';
const entity='payslip-test-email';
const cooldownMs=5*60*1000;
const sendSchema=z.object({confirm:z.literal(true),expectedEmail:z.email().max(254),requestId:z.uuid()}).strict();
const storedResult=z.object({status:z.enum(['sending','accepted','rejected','unconfirmed','not-sent'])});
type Reader=Pick<Prisma.TransactionClient,'tenant'|'user'|'auditLog'>;

async function eligibility(db:Reader,tenantId:string,userId:string){
  const [company,user]=await Promise.all([
    db.tenant.findUnique({where:{id:tenantId},select:{status:true,plan:true}}),
    db.user.findFirst({where:{id:userId,tenantId,active:true},select:{email:true,verifiedEmail:true,role:true}}),
  ]);
  const email=user?.email.toLowerCase();
  const recipient=email&&user?.verifiedEmail===email&&z.email().max(254).safeParse(email).success?email:null;
  return {recipient,serviceReady:(company?.status==='ACTIVE'||company?.status==='TRIAL')&&payslipEmailDeliveryConfigured(),user,company};
}
function result(row:{after:Prisma.JsonValue;createdAt:Date}){
  const parsed=storedResult.safeParse(row.after);
  const status=parsed.success?parsed.data.status:'unconfirmed';
  // A process interruption must not authorize invoking the provider again.
  return {status:status==='sending'&&Date.now()-row.createdAt.getTime()>45000?'unconfirmed':status,attemptedAt:row.createdAt.toISOString()};
}

export async function companyPayslipTestEmail(db:Database,ctx:Context,method:'GET'|'POST',raw:unknown){
  const tenantId=requirePayslipEmailAdmin(ctx), actorId:string=ctx.user.id;
  const scope={tenantId,action:event,entity};
  const latest=(db:Reader,where:Prisma.AuditLogWhereInput)=>db.auditLog.findFirst({where:{...scope,...where},orderBy:[{createdAt:'desc'},{id:'desc'}]});
  const findResult=(claimId:string)=>db.auditLog.findFirst({where:{tenantId,actorId,entity,entityId:claimId,action:resultEvent},orderBy:[{createdAt:'asc'},{id:'asc'}]});
  const withResult=async(claim:{id:string;createdAt:Date})=>{
    const final=await findResult(claim.id);
    return result({createdAt:claim.createdAt,after:final?.after??{status:'sending'}});
  };
  if(method==='GET'){
    const [eligible,last,limited]=await Promise.all([
      eligibility(db,tenantId,actorId),latest(db,{actorId}),latest(db,{createdAt:{gt:new Date(Date.now()-cooldownMs)}}),
    ]);
    return {recipient:eligible.recipient,serviceReady:eligible.serviceReady,preview:payslipTestPreview,lastAttempt:last?await withResult(last):null,retryAfter:limited?new Date(limited.createdAt.getTime()+cooldownMs).toISOString():null};
  }

  const {requestId,expectedEmail}=sendSchema.parse(raw);
  const claim=await db.$transaction(async tx=>{
    await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtext(${tenantId+':payslip-test-email'}))) AS advisory_lock`;
    const existing=await latest(tx,{actorId,entityId:requestId});
    if(existing)return {existing};
    const eligible=await eligibility(tx,tenantId,actorId);
    if(!eligible.recipient)throw new ForbiddenException('Verify your own email in My Profile before sending a test.');
    if(expectedEmail!==eligible.recipient)throw new ConflictException('Your verified email changed. Reopen the preview before sending.');
    if(!eligible.serviceReady)throw new ServiceUnavailableException('The payroll email service is unavailable. No test was sent.');
    const recent=await latest(tx,{createdAt:{gt:new Date(Date.now()-cooldownMs)}});
    if(recent)throw new HttpException('A company test was just requested. Wait five minutes between tests.',HttpStatus.TOO_MANY_REQUESTS);
    return {row:await tx.auditLog.create({data:{...scope,actorId,entityId:requestId,ip:ctx.ip,after:{status:'sending'}}})};
  });
  if(claim.existing)return withResult(claim.existing);
  const row=claim.row;

  const recordResult=(status:z.infer<typeof storedResult>['status'])=>({
    tenantId,actorId,entity,entityId:row.id,action:resultEvent,ip:ctx.ip,after:{status},
  });
  try{
    const final=await db.$transaction(async tx=>{
      // Recheck the currently verified address and permissions immediately before transport.
      // The user row lock serializes contact changes with the bounded provider request.
      await tx.$queryRaw`SELECT id FROM users WHERE id=${actorId}::uuid AND tenant_id=${tenantId}::uuid FOR UPDATE`;
      const eligible=await eligibility(tx,tenantId,actorId);
      const key=process.env.RESEND_API_KEY?.trim();
      let status:z.infer<typeof storedResult>['status']='not-sent';
      if(eligible.user&&eligible.recipient===expectedEmail&&eligible.serviceReady&&key){
        requirePayslipEmailAdmin({...ctx,planName:eligible.company?.plan,user:{...ctx.user,role:eligible.user.role}});
        status=await submitPayslipTestEmail(eligible.recipient,key,'tcw-payslip-test/'+digest(JSON.stringify([tenantId,actorId,requestId])));
      }
      return tx.auditLog.create({data:recordResult(status)});
    },{maxWait:5000,timeout:30000});
    return result({createdAt:row.createdAt,after:final.after});
  }catch(e){
    const saved=await findResult(row.id);
    if(saved)return result({createdAt:row.createdAt,after:saved.after});
    const status=e instanceof ForbiddenException?'not-sent':'unconfirmed';
    await db.auditLog.create({data:recordResult(status)});
    return {status,attemptedAt:row.createdAt.toISOString()};
  }
}
