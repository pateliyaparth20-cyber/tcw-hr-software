import {BadRequestException,ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import type {BranchApprovalAssignment,BranchApprovalRule,Prisma} from '@prisma/client';
import {z} from 'zod';
import type {Database} from '../../../packages/database';
import {localDate} from '../../../packages/attendance-engine';
import {hasPermission} from '../../../packages/permissions';
import {audit,requirePermission,tenant,type Context} from './context';

export const branchResources=['leave','punch-corrections'] as const;
type Resource=typeof branchResources[number];
const resourceKey=(resource:Resource)=>resource==='leave'?'leave':'attendance';
const hrCodes=new Set(['HR_ADMIN','COMPANY_OWNER']);
type Reviewer={id:string;name:string;employeeId:string|null;active:boolean;role:{scope:string;code:string;permissions:string[]}};
const selectReviewer={id:true,name:true,employeeId:true,active:true,role:{select:{scope:true,code:true,permissions:true}}} satisfies Prisma.UserSelect;
const eligible=(user:Reviewer|undefined|null,resource:Resource,action?:'APPROVE'|'REJECT')=>{
 if(!user?.active||user.role.scope!=='TENANT'||user.role.code==='EMPLOYEE')return false;
 const key=resourceKey(resource),can=(p:string)=>hasPermission(user.role.permissions,key,p);
 return can('VIEW')&&(action?can(action):can('APPROVE')&&can('REJECT'));
};
const uuid=z.string().uuid();
const input=z.object({branchId:uuid,resource:z.enum(branchResources),primaryUserId:uuid.nullable(),backupUserId:uuid.nullable(),reminderHours:z.number().int().min(1).max(168),expectedUpdatedAt:z.string().datetime().nullable()}).strict();
const unavailable=(user:Reviewer,requestEmployee:string)=>user.employeeId===requestEmployee;
const routeTitle=(r:string)=>r==='leave'?'A Time Off request':'A Punch Correction';
const routePage=(r:string)=>r==='leave'?'Time Off':'Attendance → Punch Corrections';
async function makeNotices(tx:Prisma.TransactionClient,tid:string,users:string[],resource:string,reminder=false){
 if(!users.length)return;
 await tx.notification.createMany({data:users.map(userId=>({tenantId:tid,userId,title:reminder?'Approval reminder':'Approval requested',message:routeTitle(resource)+' is waiting for review. Open '+routePage(resource)+'.'}))});
}

export async function branchApprovalRules(db:Database,ctx:Context,method:string,body:unknown,key?:string){
 const tid=tenant(ctx);requirePermission(ctx,'company','MANAGE');
 if(method==='GET'&&!key){
  const [items,branches,users]=await Promise.all([
   db.branchApprovalRule.findMany({where:{tenantId:tid},orderBy:[{resource:'asc'},{branchId:'asc'}]}),
   db.branch.findMany({where:{tenantId:tid},select:{id:true,name:true},orderBy:{name:'asc'}}),
   db.user.findMany({where:{tenantId:tid,active:true,role:{scope:'TENANT',code:{not:'EMPLOYEE'}}},select:selectReviewer,orderBy:{name:'asc'}})
  ]);
  return {items,branches,reviewers:users.flatMap(u=>{
   const resources=branchResources.filter(r=>eligible(u,r));
   return resources.length?[{id:u.id,name:u.name,role:u.role.code,resources}]:[];
  })};
 }
 if(method==='DELETE'&&key){
  const id=uuid.parse(key),{expectedUpdatedAt}=z.object({expectedUpdatedAt:z.string().datetime()}).strict().parse(body);
  return db.$transaction(async tx=>{
   const old=await tx.branchApprovalRule.findFirst({where:{tenantId:tid,id}});
   if(!old)throw new NotFoundException('Approval rule not found.');
   const deleted=await tx.branchApprovalRule.deleteMany({where:{tenantId:tid,id,updatedAt:new Date(expectedUpdatedAt)}});
   if(deleted.count!==1)throw new ConflictException('Approval rule changed. Refresh and try again.');
   await audit(tx,ctx,'BRANCH_APPROVAL_RULE_REMOVED','approval-rule',id,old);
   return {ok:true};
  });
 }
 if(method!=='PUT'||key)throw new BadRequestException('Unsupported approval rule operation.');
 const {expectedUpdatedAt,...values}=input.parse(body);
 requirePermission(ctx,resourceKey(values.resource),'VIEW');
 if(values.primaryUserId&&values.primaryUserId===values.backupUserId)throw new BadRequestException('Choose a different backup approver.');
 return db.$transaction(async tx=>{
  if(!await tx.branch.findFirst({where:{tenantId:tid,id:values.branchId},select:{id:true}}))throw new NotFoundException('Branch not found.');
  const ids=[...new Set([values.primaryUserId,values.backupUserId].filter((s):s is string=>!!s))];
  const users=await tx.user.findMany({where:{tenantId:tid,id:{in:ids}},select:selectReviewer});
  if(ids.some(id=>!eligible(users.find(u=>u.id===id),values.resource)))throw new BadRequestException('Choose active approvers with permission to review this request type.');
  const where={tenantId_branchId_resource:{tenantId:tid,branchId:values.branchId,resource:values.resource}};
  const old=await tx.branchApprovalRule.findUnique({where});
  if((old?.updatedAt.toISOString()??null)!==expectedUpdatedAt)throw new ConflictException('Approval rule changed. Refresh and try again.');
  let saved:BranchApprovalRule;
  if(old){
   const result=await tx.branchApprovalRule.updateMany({where:{id:old.id,tenantId:tid,updatedAt:old.updatedAt},data:values});
   if(result.count!==1)throw new ConflictException('Approval rule changed. Refresh and try again.');
   saved=await tx.branchApprovalRule.findUniqueOrThrow({where});
  }else saved=await tx.branchApprovalRule.create({data:{tenantId:tid,...values}});
  await audit(tx,ctx,'BRANCH_APPROVAL_RULE_SAVED','approval-rule',saved.id,old,saved);
  return saved;
 });
}

export async function branchRule(tx:Prisma.TransactionClient,tid:string,resource:Resource,employeeId:string){
 const employee=await tx.employee.findFirst({where:{tenantId:tid,id:employeeId,deletedAt:null},select:{branchId:true,managerId:true}});
 if(!employee?.branchId)return null;
 const rule=await tx.branchApprovalRule.findUnique({where:{tenantId_branchId_resource:{tenantId:tid,branchId:employee.branchId,resource}}});
 return rule?{rule,managerId:employee.managerId}:null;
}
export async function assignBranchApproval(tx:Prisma.TransactionClient,ctx:Context,resource:Resource,request:{id:string;employeeId:string},configured:NonNullable<Awaited<ReturnType<typeof branchRule>>>,now=new Date()){
 const tid=tenant(ctx),{rule,managerId}=configured;
 const [company,primary,backup]=await Promise.all([
  tx.tenant.findUniqueOrThrow({where:{id:tid},select:{timezone:true}}),
  rule.primaryUserId?tx.user.findFirst({where:{tenantId:tid,id:rule.primaryUserId},select:selectReviewer}):managerId?tx.user.findFirst({where:{tenantId:tid,employeeId:managerId,active:true},select:selectReviewer,orderBy:{id:'asc'}}):null,
  rule.backupUserId?tx.user.findFirst({where:{tenantId:tid,id:rule.backupUserId},select:selectReviewer}):null
 ]);
 const candidates=[primary,backup].filter((u):u is Reviewer=>!!u&&eligible(u,resource)&&!unavailable(u,request.employeeId));
 const employeeIds=candidates.flatMap(u=>u.employeeId?[u.employeeId]:[]);
 const today=new Date(localDate(now,company.timezone)+'T00:00:00Z');
 const [away,inactive]=await Promise.all([
  tx.leaveRequest.findMany({where:{tenantId:tid,employeeId:{in:employeeIds},status:'APPROVED',days:{gte:1},startDate:{lte:today},endDate:{gte:today}},select:{employeeId:true}}),
  tx.employee.findMany({where:{tenantId:tid,id:{in:employeeIds},OR:[{deletedAt:{not:null}},{status:{notIn:['ACTIVE','PROBATION','NOTICE']}}]},select:{id:true}})
 ]);
 const unavailableIds=new Set([...away.map(r=>r.employeeId),...inactive.map(r=>r.id)]);
 const chosen=candidates.find(u=>!u.employeeId||!unavailableIds.has(u.employeeId));
 const assignment=await tx.branchApprovalAssignment.create({data:{tenantId:tid,resource,requestId:request.id,employeeId:request.employeeId,requestedById:ctx.user.id,branchId:rule.branchId,assigneeUserId:chosen?.id??null,source:chosen?(chosen.id===primary?.id?'PRIMARY':'BACKUP'):'HR_QUEUE',dueAt:new Date(+now+rule.reminderHours*3600000),reminderHours:rule.reminderHours}});
 const initialRecipients=chosen?[chosen.id]:(await tx.user.findMany({where:{tenantId:tid,active:true,role:{code:{in:[...hrCodes]}}},select:selectReviewer})).filter(u=>eligible(u,resource)&&!unavailable(u,request.employeeId)).map(u=>u.id);
 await makeNotices(tx,tid,initialRecipients,resource);
 await audit(tx,ctx,'BRANCH_APPROVAL_ASSIGNED',resource,request.id,undefined,{assigneeUserId:assignment.assigneeUserId,source:assignment.source,branchId:assignment.branchId,dueAt:assignment.dueAt});
 return assignment;
}
export function routeFor(db:Prisma.TransactionClient,tid:string,resource:Resource,requestId:string){
 return db.branchApprovalAssignment.findUnique({where:{tenantId_resource_requestId:{tenantId:tid,resource,requestId}}});
}
export async function assignedRequests(db:Prisma.TransactionClient,ctx:Context,resource:Resource){
 if(!eligible(ctx.user,resource))return [];
 const rows=await db.branchApprovalAssignment.findMany({where:{tenantId:tenant(ctx),resource,assigneeUserId:ctx.user.id,status:'PENDING'},select:{requestId:true}});
 return rows.map(r=>r.requestId);
}
export async function routeMap(db:Prisma.TransactionClient,tid:string,resource:Resource,ids:string[]){
 const rows=await db.branchApprovalAssignment.findMany({where:{tenantId:tid,resource,requestId:{in:ids}}});
 return new Map(rows.map(r=>[r.requestId,r]));
}
export function canDecideRoute(ctx:Context,route:BranchApprovalAssignment,action:'APPROVE'|'REJECT'){
 return route.status==='PENDING'&&route.employeeId!==ctx.user.employeeId&&eligible(ctx.user,route.resource as Resource,action)&&(route.assigneeUserId?ctx.user.id===route.assigneeUserId:hrCodes.has(ctx.user.role.code));
}
export function publicRoute(route:BranchApprovalAssignment|null|undefined){
 return route?{source:route.source,status:route.status,dueAt:route.dueAt}:null;
}
export async function closeBranchRoute(tx:Prisma.TransactionClient,route:BranchApprovalAssignment,status:string){
 const changed=await tx.branchApprovalAssignment.updateMany({where:{id:route.id,tenantId:route.tenantId,status:'PENDING',assigneeUserId:route.assigneeUserId},data:{status}});
 if(changed.count!==1)throw new ConflictException('The assigned approval has already been reviewed.');
}

export async function handoffBranchToHr(tx:Prisma.TransactionClient,route:BranchApprovalAssignment,reviewerId:string){
 await tx.branchApprovalAssignment.updateMany({where:{id:route.id,tenantId:route.tenantId,status:'APPROVED'},data:{status:'PENDING',source:'HR_QUEUE',assigneeUserId:null,remindedAt:null,dueAt:new Date(Date.now()+route.reminderHours*3600000)}});
 const users=await tx.user.findMany({where:{tenantId:route.tenantId,active:true,id:{not:reviewerId},role:{code:{in:[...hrCodes]}}},select:selectReviewer});
 await makeNotices(tx,route.tenantId,users.filter(u=>!unavailable(u,route.employeeId)&&eligible(u,'leave')).map(u=>u.id),'leave');
}

export async function remindBranchApprovals(db:Database,now=new Date()){
 const due=await db.branchApprovalAssignment.findMany({where:{status:'PENDING',remindedAt:null,dueAt:{lte:now}},orderBy:[{dueAt:'asc'},{id:'asc'}],take:100});
 for(const row of due)await db.$transaction(async tx=>{
  const resource=row.resource as Resource;
  if(!branchResources.includes(resource))return;
  const changed=await tx.branchApprovalAssignment.updateMany({where:{tenantId:row.tenantId,id:row.id,status:'PENDING',remindedAt:null,dueAt:{lte:now}},data:{remindedAt:now}});
  if(changed.count!==1)return;
  const ref={tenantId:row.tenantId,id:row.requestId,status:'PENDING'};
  const request=resource==='leave'?await tx.leaveRequest.findFirst({where:ref,select:{id:true}}):await tx.attendanceCorrectionRequest.findFirst({where:ref,select:{id:true}});
  if(!request)return;
  const assignee=row.assigneeUserId?await tx.user.findFirst({where:{id:row.assigneeUserId,tenantId:row.tenantId},select:selectReviewer}):null;
  const available=eligible(assignee,resource)&&assignee&&!unavailable(assignee,row.employeeId);
  if(available&&assignee){await makeNotices(tx,row.tenantId,[assignee.id],resource,true);return;}
  if(row.assigneeUserId){
   await tx.branchApprovalAssignment.updateMany({where:{tenantId:row.tenantId,id:row.id,status:'PENDING'},data:{assigneeUserId:null,source:'HR_QUEUE'}});
   if(resource==='leave')await tx.approvalRequest.updateMany({where:{tenantId:row.tenantId,resource,requestId:row.requestId,stage:'MANAGER'},data:{stage:'HR'}});
  }
  const hr=await tx.user.findMany({where:{tenantId:row.tenantId,active:true,role:{code:{in:[...hrCodes]}}},select:selectReviewer});
  const firstReviewer=resource==='leave'?(await tx.approvalRequest.findUnique({where:{tenantId_resource_requestId:{tenantId:row.tenantId,resource,requestId:row.requestId}},select:{managerReviewerId:true}}))?.managerReviewerId:null;
  await makeNotices(tx,row.tenantId,hr.filter(u=>u.id!==firstReviewer&&!unavailable(u,row.employeeId)&&eligible(u,resource)).map(u=>u.id),resource,true);
 });
}

export function startBranchApprovalReminders(db:Database){
 let inFlight:Promise<void>|undefined;
 const tick=()=>{if(!inFlight)inFlight=remindBranchApprovals(db).catch(()=>console.error(JSON.stringify({event:'branch_approval_reminders_failed'}))).finally(()=>{inFlight=undefined;});};
 const timer=setInterval(tick,60_000);timer.unref();tick();
 return async()=>{clearInterval(timer);await inFlight;};
}
