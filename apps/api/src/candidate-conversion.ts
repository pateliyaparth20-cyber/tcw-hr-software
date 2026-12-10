import {BadRequestException,ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import type {Database} from '../../../packages/database';
import {restrictedRoles} from '../../../packages/permissions';
import {employeeSchema,id} from '../../../packages/validation';
import {audit,requirePermission,tenant,type Context} from './context';
import {lockSalaryInputs} from './payroll-lock';
import {startEmployeeChecklist} from './people-operations';

const inputSchema=employeeSchema.pick({
  employeeCode:true,firstName:true,lastName:true,email:true,phone:true,joiningDate:true,employmentType:true
}).extend({expectedUpdatedAt:z.iso.datetime()}).strict();

const summarySelect={id:true,employeeCode:true,status:true} as const;

export async function convertCandidate(db:Database,ctx:Context,candidateId:string,body:unknown){
  const tenantId=tenant(ctx);
  requirePermission(ctx,'recruitment','EDIT');
  requirePermission(ctx,'employees','VIEW');
  requirePermission(ctx,'employees','CREATE');
  requirePermission(ctx,'employees','EDIT');
  if(restrictedRoles.has(ctx.user.role.code))throw new ForbiddenException('Employee records are managed by HR.');
  id.parse(candidateId);
  const {expectedUpdatedAt,...input}=inputSchema.parse(body);

  return db.$transaction(async tx=>{
    // Match employee creation/import order, and serialize conversion against candidate edits.
    await lockSalaryInputs(tx,tenantId);
    await tx.$queryRaw`SELECT id FROM tenants WHERE id=${tenantId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM candidates WHERE id=${candidateId}::uuid AND tenant_id=${tenantId}::uuid FOR UPDATE`;
    const candidate=await tx.candidate.findFirst({where:{id:candidateId,tenantId}});
    if(!candidate)throw new NotFoundException('Candidate not found.');
    if(candidate.convertedEmployeeId){
      const employee=await tx.employee.findFirst({where:{tenantId,id:candidate.convertedEmployeeId,deletedAt:null},select:summarySelect});
      if(!employee)throw new ConflictException('This candidate was already converted. The linked employee profile is archived.');
      return {employee,alreadyConverted:true};
    }
    if(candidate.updatedAt.toISOString()!==expectedUpdatedAt)throw new ConflictException('Candidate changed. Close this form and reopen the latest profile.');
    if(candidate.stage!=='HIRED')throw new ConflictException('Move the candidate to Hired after they accept the offer.');
    const job=await tx.job.findFirst({where:{tenantId,id:candidate.jobId},select:{departmentId:true}});
    if(!job)throw new BadRequestException('The candidate must have a valid company job.');
    const company=await tx.tenant.findUniqueOrThrow({where:{id:tenantId},select:{employeeLimit:true}});
    if(await tx.employee.count({where:{tenantId,deletedAt:null}})>=company.employeeLimit)throw new ConflictException('Your plan employee limit has been reached.');
    const reserved=await tx.employee.findFirst({where:{tenantId,OR:[
      {employeeCode:{equals:input.employeeCode,mode:'insensitive'}},
      {email:{in:[input.email,candidate.email],mode:'insensitive'}}
    ]},select:{deletedAt:true}});
    if(reserved)throw new ConflictException(reserved.deletedAt?'This employee ID or email is reserved by an archived employee.':'This employee ID or email is already used by an employee.');

    // The draft is an inactive employee, not a payroll participant or a login account.
    // Assignment, activation and app access remain deliberate HR actions.
    const employee=await tx.employee.create({data:{tenantId,...input,departmentId:job.departmentId,status:'INACTIVE'},select:summarySelect});
    const checklistTasks=await startEmployeeChecklist(tx,ctx,employee.id,'JOINING');
    await tx.candidate.update({where:{tenantId_id:{tenantId,id:candidateId}},data:{convertedEmployeeId:employee.id}});
    await audit(tx,ctx,'CANDIDATE_CONVERTED_TO_EMPLOYEE_DRAFT','recruitment',candidateId,undefined,{employeeId:employee.id,checklistTasks});
    return {employee,alreadyConverted:false,checklistTasks};
  });
}
