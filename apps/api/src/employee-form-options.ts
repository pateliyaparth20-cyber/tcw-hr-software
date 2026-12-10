import {ForbiddenException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import type {Database} from '../../../packages/database';
import {hasPermission,restrictedRoles} from '../../../packages/permissions';
import {FieldValidationError} from '../../../packages/validation/field-errors';
import {requirePermission,tenant,type Context} from './context';

export async function employeeFormOptions(db:Database,ctx:Context){
  const tenantId=tenant(ctx);
  const role=ctx.user.role;
  if(restrictedRoles.has(role.code))throw new ForbiddenException('Only HR administrators can edit employee records.');
  requirePermission(ctx,'employees',hasPermission(role.permissions,'employees','CREATE')?'CREATE':'EDIT');
  const master={where:{tenantId},select:{id:true,name:true},orderBy:[{name:'asc' as const},{id:'asc' as const}]};
  const [departments,teams,branches,designations,shifts,locations,people]=await Promise.all([
    db.department.findMany(master),db.team.findMany(master),db.branch.findMany(master),db.designation.findMany(master),
    db.shift.findMany(master),db.location.findMany(master),
    db.employee.findMany({where:{tenantId,deletedAt:null,status:{not:'INACTIVE'}},select:{id:true,firstName:true,lastName:true,employeeCode:true},orderBy:[{firstName:'asc'},{lastName:'asc'},{id:'asc'}]})
  ]);
  return {departments,teams,branches,designations,shifts,locations,managers:people.map(p=>({id:p.id,name:[p.firstName,p.lastName].filter(Boolean).join(' ')+' · '+p.employeeCode}))};
}

type EmployeeNames={designation:string;personal:{workLocation?:string}};
export async function verifyEmployeeMasterNames(tx:Pick<Prisma.TransactionClient,'designation'|'location'>,tenantId:string,input:EmployeeNames,previous?:EmployeeNames){
  const designation=input.designation.trim();
  const location=input.personal.workLocation?.trim();
  const errors:Record<string,string>={};
  if(designation&&designation!==previous?.designation){
    const isId=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(designation);
    const match=await tx.designation.findFirst({where:{tenantId,OR:[{name:{equals:designation,mode:'insensitive'}},...(isId?[{id:designation}]:[])]},select:{name:true},orderBy:{id:'asc'}});
    if(match)input.designation=match.name;
    else errors.designation='Select a designation from Organization settings.';
  }
  if(location&&location!==previous?.personal.workLocation){
    const match=await tx.location.findFirst({where:{tenantId,name:{equals:location,mode:'insensitive'}},select:{name:true},orderBy:{id:'asc'}});
    if(match)input.personal.workLocation=match.name;
    else errors['personal.workLocation']='Select a work location from Organization settings.';
  }
  if(Object.keys(errors).length)throw new FieldValidationError(errors);
}
