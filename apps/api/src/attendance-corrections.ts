import {assignBranchApproval,assignedRequests,branchRule,canDecideRoute,closeBranchRoute,publicRoute,routeFor,routeMap} from './branch-approvals';
import {BadRequestException,ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import type {AttendanceDaily,Prisma,Shift} from '@prisma/client';
import {z} from 'zod';
import type {Database} from '../../../packages/database';
import {attendanceCalculationPunches,attendancePayableUnits,attendancePunchDrivenBreaks,attendanceWorkdayDate,calculateAttendance,localDate,monthBounds,zonedMinute} from '../../../packages/attendance-engine';
import {hasPermission} from '../../../packages/permissions';
import {id} from '../../../packages/validation';
import {policyAttendanceStatus} from '../../../packages/workforce-rules';
import {assertAttendanceUnlocked,shiftBreakWindow} from './attendance-automation';
import {audit,requirePermission,tenant,type Context} from './context';
import {lockPayrollPeriod} from './payroll-lock';
import {employeePolicyThresholds} from './workforce-settings';

const monthFormat=z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const requestInput=z.object({attendanceId:id,punchType:z.enum(['IN','OUT']),localTime:z.string().regex(/^20\d{2}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/),reason:z.string().trim().min(5).max(1000)}).strict();
const reviewInput=z.object({id,decision:z.enum(['APPROVED','REJECTED']),note:z.string().trim().min(3).max(1000).optional()}).strict();
const workDate=(date:Date)=>date.toISOString().slice(0,10);

export function correctionInstant(value:string,timezone:string){
  const [day,clock]=value.split('T'),[hour,minute]=clock.split(':').map(Number);
  const calendar=new Date(day+'T00:00:00.000Z');
  if(!Number.isFinite(+calendar)||workDate(calendar)!==day)throw new BadRequestException('Enter a valid punch date.');
  const instant=zonedMinute(day,hour*60+minute,timezone);
  const formatter=new Intl.DateTimeFormat('en-GB',{timeZone:timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const exact=(d:Date)=>localDate(d,timezone)===day&&formatter.format(d)===clock;
  if(!exact(instant)||[-3600000,-1800000,1800000,3600000].some(delta=>exact(new Date(+instant+delta))))throw new BadRequestException('The selected local time is skipped or repeated in this shift timezone.');
  return instant;
}
type Punch={punchTime:Date;punchType:string;verificationType?:string|null;rawPayload?:unknown};
type Thresholds={fullDayMinutes:number;halfDayMinutes:number;policyEnabled:boolean};
export function projectPunchCorrection(row:Pick<AttendanceDaily,'date'|'status'|'dayType'|'leaveUnits'|'payableUnits'|'correctionNote'>,shift:Shift,raw:Punch[],punchType:string,punchTime:Date,thresholds:Thresholds,now=new Date()){
  const day=workDate(row.date),night=shift.endMinute<=shift.startMinute;
  const shiftStart=zonedMinute(day,shift.startMinute,shift.timezone);
  const shiftEnd=zonedMinute(day,(night?1440:0)+shift.endMinute,shift.timezone);
  if(row.status!=='MISSING_PUNCH'||row.dayType!=='WORKING'||row.leaveUnits!==0||row.correctionNote||now<shiftEnd||punchTime>now||attendanceWorkdayDate(punchTime,shift.startMinute,shift.endMinute,shift.timezone)!==day)return null;
  const existing=attendanceCalculationPunches([...raw].sort((a,b)=>+a.punchTime-+b.punchTime));
  if(existing.some(p=>+p.punchTime===+punchTime))return null;
  const punches=[...existing,{punchTime,punchType,verificationType:'CORRECTION_APPROVAL'}].sort((a,b)=>+a.punchTime-+b.punchTime);
  // A single correction must restore chronological IN/OUT pairs.
  if(!existing.length||punches.length%2||punches.some((p,i)=>p.punchType!==(i%2===0?'IN':'OUT')))return null;
  const breaks=attendancePunchDrivenBreaks(shift,punches)?null:shiftBreakWindow(day,shift);
  const calculated=calculateAttendance(punches.map(p=>({time:p.punchTime,type:p.punchType as 'IN'|'OUT'})),{shiftStart,shiftEnd,breakStart:breaks?.start,breakEnd:breaks?.end,graceMinutes:shift.graceMinutes,earlyOutGraceMinutes:shift.earlyOutGraceMinutes,fullDayMinutes:thresholds.fullDayMinutes,halfDayMinutes:thresholds.halfDayMinutes,overtimeAfterMinutes:shift.overtimeAfterMinutes});
  const status=policyAttendanceStatus(calculated.status,calculated.workMinutes,thresholds.halfDayMinutes,thresholds.policyEnabled);
  if(status==='MISSING_PUNCH')return null;
  const payableUnits=attendancePayableUnits(status,calculated.workMinutes,thresholds.halfDayMinutes);
  return {...calculated,status,payableUnits,deltaUnits:payableUnits-row.payableUnits};
}

const teamRoles=new Set(['MANAGER','TEAM_LEADER']);
export function canReviewCorrection(ctx:Context,employeeId:string,managerId:string|null|undefined,decision='APPROVE'){
  if(employeeId===ctx.user.employeeId)return false;
  const permission=ctx.user.role.permissions as string[];
  if(hasPermission(permission,'attendance','MANAGE'))return true;
  return teamRoles.has(ctx.user.role.code)&&managerId===ctx.user.employeeId&&hasPermission(permission,'attendance',decision);
}
async function projection(db:Prisma.TransactionClient,tid:string,row:AttendanceDaily,punchType:string,punchTime:Date){
  const shift=row.shiftId?await db.shift.findFirst({where:{tenantId:tid,id:row.shiftId}}):null;
  if(!shift)return null;
  const day=workDate(row.date),night=shift.endMinute<=shift.startMinute;
  const start=zonedMinute(day,night?shift.startMinute-240:0,shift.timezone),end=zonedMinute(day,night?1440+shift.startMinute-240:1440,shift.timezone);
  const raw=await db.attendancePunch.findMany({where:{tenantId:tid,employeeId:row.employeeId,punchTime:{gte:start,lt:end}},select:{punchTime:true,punchType:true,verificationType:true,rawPayload:true}});
  const thresholds=await employeePolicyThresholds(db,tid,row.employeeId,day,shift);
  return projectPunchCorrection(row,shift,raw,punchType,punchTime,thresholds);
}

export async function attendanceCorrections(db:Database,ctx:Context,method:string,input:unknown,query:any,reviewing:boolean,scope:string[]|null){
  const tid=tenant(ctx);requirePermission(ctx,'attendance','VIEW');
  if(method==='GET'&&!reviewing){
    const month=monthFormat.parse(query.month),{first,next}=monthBounds(month);
    const assigned=scope?await assignedRequests(db,ctx,'punch-corrections'):[];
    const where={tenantId:tid,date:{gte:first,lt:next},...(scope?{OR:[{employeeId:{in:scope}},...(assigned.length?[{id:{in:assigned},status:'PENDING'}]:[])]}:{})};
    const onlyPending=query.status==='PENDING';
    const page=z.coerce.number().int().min(1).max(10000).parse(query.page??1),pageSize=25;
    const [requests,pendingCount,missing,locked,total]=await Promise.all([
      db.attendanceCorrectionRequest.findMany({where:onlyPending?{...where,status:'PENDING'}:where,orderBy:[{date:'desc'},{createdAt:'desc'},{id:'desc'}],skip:(page-1)*pageSize,take:pageSize}),
      db.attendanceCorrectionRequest.count({where:{...where,status:'PENDING'}}),
      ctx.user.employeeId?db.attendanceDaily.findMany({where:{tenantId:tid,employeeId:ctx.user.employeeId,date:{gte:first,lt:next},status:'MISSING_PUNCH',dayType:'WORKING',leaveUnits:0,correctionNote:'',lockedAt:null},select:{id:true,date:true,shiftId:true}}):[],
      db.attendancePeriodLock.findUnique({where:{tenantId_month:{tenantId:tid,month}},select:{status:true}}),
      db.attendanceCorrectionRequest.count({where:onlyPending?{...where,status:'PENDING'}:where})
    ]);
    const ids=requests.filter(r=>r.status==='PENDING').map(r=>r.attendanceId);
    const [days,shifts,employees,ownPending]=await Promise.all([
      ids.length?db.attendanceDaily.findMany({where:{tenantId:tid,id:{in:ids}}}):[],
      missing.length?db.shift.findMany({where:{tenantId:tid},select:{id:true,startMinute:true,endMinute:true,timezone:true}}):[],
      requests.length?db.employee.findMany({where:{tenantId:tid,id:{in:[...new Set(requests.map(r=>r.employeeId))]}},select:{id:true,firstName:true,lastName:true,managerId:true,deletedAt:true}}):[],
      missing.length?db.attendanceCorrectionRequest.findMany({where:{tenantId:tid,employeeId:ctx.user.employeeId,date:{gte:first,lt:next},status:'PENDING'},select:{attendanceId:true}}):[]
    ]);
    const ownPendingIds=new Set(ownPending.map(r=>r.attendanceId));
    const daysById=new Map(days.map(d=>[d.id,d])),people=new Map(employees.map(e=>[e.id,e])),shiftById=new Map(shifts.map(s=>[s.id,s])),now=Date.now();
    const routes=await routeMap(db,tid,'punch-corrections',requests.map(r=>r.id));
    const items=await Promise.all(requests.map(async r=>{
      const e=people.get(r.employeeId),live=daysById.get(r.attendanceId);
      const projected=r.status==='PENDING'&&live&&live.employeeId===r.employeeId?await projection(db,tid,live,r.punchType,r.punchTime):null;
      const route=routes.get(r.id);
      const canReview=(action:'APPROVE'|'REJECT')=>route?canDecideRoute(ctx,route,action):!!e&&canReviewCorrection(ctx,e.id,e.managerId,action);
      return {...r,approvalRouting:publicRoute(route),employeeName:e?(e.firstName+' '+e.lastName).trim():'Former employee',currentPayableUnits:live?.payableUnits??null,proposedPayableUnits:projected?.payableUnits??null,canApprove:!!e&&!e.deletedAt&&!!projected&&locked?.status!=='LOCKED'&&r.status==='PENDING'&&canReview('APPROVE'),canReject:!!e&&r.status==='PENDING'&&canReview('REJECT')};
    }));
    const eligible=locked?.status==='LOCKED'?[]:missing.flatMap(r=>{
      const shift=r.shiftId?shiftById.get(r.shiftId):null,day=workDate(r.date);
      return shift&&!ownPendingIds.has(r.id)&&now>=+zonedMinute(day,shift.endMinute+(shift.endMinute<=shift.startMinute?1440:0),shift.timezone)?[{id:r.id,date:day,timezone:shift.timezone}]:[];
    }).sort((a,b)=>b.date.localeCompare(a.date));
    return {items,eligible,pendingCount,page,pageSize,total};
  }
  if(method!=='POST')throw new BadRequestException('Unsupported attendance correction operation.');
  if(!reviewing){
    const data=requestInput.parse(input),employeeId=ctx.user.employeeId;
    if(!employeeId)throw new ForbiddenException('Link your employee record before requesting a correction.');
    const located=await db.attendanceDaily.findFirst({where:{id:data.attendanceId,tenantId:tid,employeeId},select:{date:true}});
    if(!located)throw new NotFoundException('Attendance record not found.');
    return db.$transaction(async tx=>{
      await lockPayrollPeriod(tx,tid,workDate(located.date).slice(0,7));
      const row=await tx.attendanceDaily.findFirst({where:{id:data.attendanceId,tenantId:tid,employeeId}});
      if(!row)throw new NotFoundException('Attendance record not found.');
      await assertAttendanceUnlocked(tx,tid,row.date);
      const shift=row.shiftId?await tx.shift.findFirst({where:{tenantId:tid,id:row.shiftId}}):null;
      if(!shift||row.lockedAt)throw new ConflictException('This attendance record cannot be corrected.');
      const punchTime=correctionInstant(data.localTime,shift.timezone);
      if(!await projection(tx,tid,row,data.punchType,punchTime))throw new BadRequestException('Choose the one missing IN or OUT time for a completed shift. Ask HR to review days with multiple errors or leave.');
      if(await tx.attendanceCorrectionRequest.findFirst({where:{tenantId:tid,employeeId,date:row.date,status:'PENDING'},select:{id:true}}))throw new ConflictException('A correction is already pending for this day.');
      const request=await tx.attendanceCorrectionRequest.create({data:{tenantId:tid,employeeId,attendanceId:row.id,date:row.date,punchType:data.punchType,punchTime,timezone:shift.timezone,reason:data.reason}});
      const rule=await branchRule(tx,tid,'punch-corrections',employeeId);
      if(rule)await assignBranchApproval(tx,ctx,'punch-corrections',request,rule);
      await audit(tx,ctx,'ATTENDANCE_CORRECTION_REQUESTED','attendance',request.id,undefined,request);
      return request;
    });
  }
  const data=reviewInput.parse(input);
  if(data.decision==='REJECTED'&&!data.note)throw new BadRequestException('Enter a reason for rejecting the request.');
  const route=await routeFor(db,tid,'punch-corrections',data.id);
  const assignedToUser=route?.assigneeUserId===ctx.user.id;
  const located=await db.attendanceCorrectionRequest.findFirst({where:{id:data.id,tenantId:tid,employeeId:scope&&!assignedToUser?{in:scope}:undefined},select:{date:true,employeeId:true}});
  if(!located)throw new NotFoundException('Correction request not found.');
  return db.$transaction(async tx=>{
    // Recording a punch acquires the employee lock before the period lock.
    await tx.$queryRaw`SELECT id FROM employees WHERE id = ${located.employeeId}::uuid AND tenant_id = ${tid}::uuid FOR UPDATE`;
    await lockPayrollPeriod(tx,tid,workDate(located.date).slice(0,7));
    const request=await tx.attendanceCorrectionRequest.findFirst({where:{id:data.id,tenantId:tid}});
    if(!request)throw new NotFoundException('Correction request not found.');
    const employee=await tx.employee.findFirst({where:{tenantId:tid,id:request.employeeId},select:{id:true,managerId:true,deletedAt:true}});
    const assignment=await routeFor(tx,tid,'punch-corrections',request.id);
    if(assignment&&request.status!=='PENDING')throw new ConflictException('This request has already been reviewed.');
    const action=data.decision==='APPROVED'?'APPROVE':'REJECT';
    if(!employee||!(assignment?canDecideRoute(ctx,assignment,action):canReviewCorrection(ctx,employee.id,employee.managerId,action)))throw new ForbiddenException('Only a permitted reviewer other than the request owner can make this decision.');
    if(request.status!=='PENDING')throw new ConflictException('This request has already been reviewed.');
    if(data.decision==='APPROVED'){
      if(employee.deletedAt)throw new ConflictException('This employee has been archived.');
      await assertAttendanceUnlocked(tx,tid,request.date);
      const row=await tx.attendanceDaily.findFirst({where:{id:request.attendanceId,tenantId:tid,employeeId:request.employeeId,date:request.date}});
      const change=row&&!row.lockedAt?await projection(tx,tid,row,request.punchType,request.punchTime):null;
      if(!row||!change)throw new ConflictException('Attendance has changed. Reject this request and ask the employee to send a new one if needed.');
      const {deltaUnits,...values}=change;
      const created=await tx.attendancePunch.create({data:{tenantId:tid,employeeId:request.employeeId,sourceId:'correction-'+request.id,punchTime:request.punchTime,punchType:request.punchType,verificationType:'CORRECTION_APPROVAL',processedAt:new Date(),rawPayload:{source:'EMPLOYEE_CORRECTION_APPROVAL',requestId:request.id,actorId:ctx.user.id}}});
      const updated=await tx.attendanceDaily.update({where:{id:row.id},data:{...values,exceptionCode:'',syncedAt:new Date()}});
      await audit(tx,ctx,'ATTENDANCE_CORRECTION_APPLIED','attendance',row.id,row,{...updated,requestId:request.id,addedPunchId:created.id,deltaUnits});
    }
    if(assignment)await closeBranchRoute(tx,assignment,data.decision);
    const updated=await tx.attendanceCorrectionRequest.update({where:{id:request.id},data:{status:data.decision,reviewedBy:ctx.user.id,reviewedAt:new Date(),reviewNote:data.note}});
    await audit(tx,ctx,'ATTENDANCE_CORRECTION_REVIEWED','attendance',request.id,request,updated);
    return updated;
  },{timeout:30000});
}
