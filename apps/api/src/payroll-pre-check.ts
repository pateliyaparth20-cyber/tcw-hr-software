import {BadRequestException,ForbiddenException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import type {Database} from '../../../packages/database';
import {monthBounds} from '../../../packages/attendance-engine';
import {manualSalary} from '../../../packages/payroll-engine/manual';
import {employeeScope,requirePermission,tenant,type Context} from './context';
import {validEmployeeBank} from './payouts';

const payFields={employeeId:true,employeeName:true,employeeCode:true,gross:true,net:true,deductions:true,unpaidLeaveUnits:true,absentDays:true,payableUnits:true,overtimeMinutes:true,components:true} satisfies Prisma.PayrollItemSelect;
type PayLine=Prisma.PayrollItemGetPayload<{select:typeof payFields}>;
function overtimePay(line:PayLine){
 return Array.isArray(line.components)?line.components.reduce<number>((total,component)=>{
  if(!component||typeof component!=='object'||Array.isArray(component))return total;
  return component.type==='EARNING'&&component.name==='Overtime'&&typeof component.amount==='number'?total+component.amount:total;
 },0):0;
}
export async function payrollPreCheck(db:Database,ctx:Context,month:string){
 const tid=tenant(ctx);
 requirePermission(ctx,'payroll','VIEW');
 if(await employeeScope(db,ctx))throw new ForbiddenException('Payroll Pre-Check is available to the company payroll team.');
 if(!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month))throw new BadRequestException('Choose a valid payroll month.');
 const {first,next}=monthBounds(month);
 const previousMonth=new Date(first.getTime()-86400000).toISOString().slice(0,7);
 return db.$transaction(async tx=>{
  const [run,priorRun,company,pendingCorrections]=await Promise.all([
   tx.payrollRun.findUnique({where:{tenantId_month:{tenantId:tid,month}},select:{id:true,status:true,items:{select:payFields}}}),
   tx.payrollRun.findFirst({where:{tenantId:tid,month:previousMonth,status:'LOCKED'},select:{items:{select:payFields}}}),
   tx.tenant.findUniqueOrThrow({where:{id:tid},select:{currency:true}}),
   tx.attendanceCorrectionRequest.count({where:{tenantId:tid,status:'PENDING',date:{gte:first,lt:next}}})
  ]);
  const prepared=!!run&&['REVIEW','APPROVED'].includes(run.status);
  const current=prepared?run.items:[];
  const bankCheckApplies=company.currency==='INR';
  const ids=current.filter(item=>item.net>0).map(item=>item.employeeId);
  const bankRows=bankCheckApplies&&ids.length?await tx.employee.findMany({where:{tenantId:tid,id:{in:ids},deletedAt:null},select:{id:true,personal:true}}):[];
  const validBankIds=new Set(bankRows.filter(e=>e.personal&&typeof e.personal==='object'&&!Array.isArray(e.personal)&&validEmployeeBank(e.personal)).map(e=>e.id));
  const previous=new Map(priorRun?.items.map(item=>[item.employeeId,item]));
  const rows=current.map(item=>{
   const prior=previous.get(item.employeeId),bankIssue=bankCheckApplies&&item.net>0&&!validBankIds.has(item.employeeId);
   const delta=prior?{net:item.net-prior.net,gross:item.gross-prior.gross,deductions:item.deductions-prior.deductions,overtimePay:overtimePay(item)-overtimePay(prior),overtimeMinutes:item.overtimeMinutes-prior.overtimeMinutes,unpaidLeaveUnits:item.unpaidLeaveUnits-prior.unpaidLeaveUnits,absentDays:item.absentDays-prior.absentDays,payableUnits:item.payableUnits-prior.payableUnits}:null;
   const manual=!!manualSalary(item.components);
   return {employeeId:item.employeeId,employeeName:item.employeeName,employeeCode:item.employeeCode,net:item.net,previousNet:prior?.net??null,delta,bankIssue,manual};
  });
  const items=rows.filter(row=>row.bankIssue||row.manual||(row.delta?Object.values(row.delta).some(Boolean):!!priorRun));
  items.sort((a,b)=>Number(b.bankIssue)-Number(a.bankIssue)||Math.abs(b.delta?.net??0)-Math.abs(a.delta?.net??0)||a.employeeCode.localeCompare(b.employeeCode));
  return {month,runId:run?.id??null,prepared,previousMonth,hasBaseline:!!priorRun,pendingCorrections,bankCheckApplies,bankIssues:items.filter(r=>r.bankIssue).length,netChanges:items.filter(r=>r.delta?.net).length,employeeCount:rows.length,items};
 },{isolationLevel:'RepeatableRead'});
}
