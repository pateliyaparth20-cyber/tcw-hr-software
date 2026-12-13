import {ForbiddenException,NotFoundException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import type {Database} from '../../../packages/database';
import {id} from '../../../packages/validation';
import {companyPayslipEmailRevision} from './payslip-email-settings';
import {employeeScope,requirePermission,tenant,type Context} from './context';

type Candidate={employeeId:string|null;email:string;verifiedEmail:string|null};
export const normalizePayslipEmail=(email:string|null)=>email?.trim().toLowerCase()??'';

export function eligiblePayslipRecipients<T extends Candidate>(items:readonly {employeeId:string}[],accounts:readonly T[]){
  const employees=new Set(items.map(item=>item.employeeId));
  const byEmployee=new Map<string,T[]>();
  const byEmail=new Map<string,Set<string>>();
  for(const account of accounts){
    if(!account.employeeId||!employees.has(account.employeeId))continue;
    const entries=byEmployee.get(account.employeeId)??[];
    entries.push(account);
    byEmployee.set(account.employeeId,entries);
    const current=normalizePayslipEmail(account.email);
    if(current){
      const holders=byEmail.get(current)??new Set<string>();
      holders.add(account.employeeId);
      byEmail.set(current,holders);
    }
  }
  const recipients:(T&{employeeId:string})[]=[];
  const counts={total:employees.size,ready:0,missingVerifiedEmail:0,noActiveEmployeeAccount:0,ambiguousEmployeeAccounts:0};
  for(const employeeId of employees){
    const linked=byEmployee.get(employeeId)??[];
    if(!linked.length){counts.noActiveEmployeeAccount++;continue;}
    if(linked.length!==1){counts.ambiguousEmployeeAccounts++;continue;}
    const email=normalizePayslipEmail(linked[0].email);
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email!==normalizePayslipEmail(linked[0].verifiedEmail)){counts.missingVerifiedEmail++;continue;}
    if((byEmail.get(email)?.size??0)>1){counts.ambiguousEmployeeAccounts++;continue;}
    counts.ready++;
    recipients.push({...linked[0],employeeId,email});
  }
  return {counts,recipients};
}

export function countPayslipEmailReadiness(items:readonly {employeeId:string}[],accounts:readonly Candidate[]){
  return eligiblePayslipRecipients(items,accounts).counts;
}

export async function findPayslipAccounts(tx:Prisma.TransactionClient,tenantId:string,items:readonly {employeeId:string}[]){
  if(!items.length)return [];
  return tx.user.findMany({
    where:{tenantId,active:true,employeeId:{in:items.map(i=>i.employeeId)},role:{code:'EMPLOYEE',scope:'TENANT'}},
    select:{id:true,employeeId:true,email:true,verifiedEmail:true},
  });
}

export async function payslipEmailReadiness(db:Database,ctx:Context,runId:string){
  const tenantId=tenant(ctx);
  requirePermission(ctx,'payroll','APPROVE');
  if(ctx.session.proxyParentSessionId||await employeeScope(db,ctx))throw new ForbiddenException('Direct payroll approver access is required.');
  const parsedId=id.parse(runId);
  return db.$transaction(async tx=>{
    const run=await tx.payrollRun.findFirst({where:{id:parsedId,tenantId},select:{id:true,month:true,status:true,lockedAt:true}});
    if(!run)throw new NotFoundException('Payroll run not found.');
    const items=await tx.payrollItem.findMany({where:{tenantId,runId:run.id},select:{employeeId:true}});
    const accounts=await findPayslipAccounts(tx,tenantId,items);
    return {
      runId:run.id,month:run.month,locked:run.status==='LOCKED'&&!!run.lockedAt,
      deliveryEnabled:!!await companyPayslipEmailRevision(tx,tenantId),...countPayslipEmailReadiness(items,accounts),
    };
  },{isolationLevel:'RepeatableRead'});
}
