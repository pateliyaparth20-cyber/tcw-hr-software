import {BadRequestException, ForbiddenException, NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import type {Database} from '../../../packages/database';
import {localDate,zonedMinute} from '../../../packages/attendance-engine';
import {billingLimited, coreCompanyAccess} from '../../../packages/billing-access';
import {planAllowsResource} from '../../../packages/plan-access';
import {hasPermission} from '../../../packages/permissions';
import {date, id} from '../../../packages/validation';
import {requirePermission, tenant, type Context} from './context';
import {reportsAccess, requireReportsAccess} from './reports-access';

const reports={
  employees:'employees',attendance:'attendance',leave:'leave',payroll:'payroll','payroll-items':'payroll',
  expenses:'expenses',assets:'assets',goals:'performance',candidates:'recruitment',
} as const;
const dateString=z.string().refine(value=>date.safeParse(value).success,'Choose a valid date.');
const preference=z.object({
  name:z.string().trim().min(1).max(70),
  report:z.enum(Object.keys(reports) as [keyof typeof reports,...(keyof typeof reports)[]]),
  from:z.union([dateString,z.literal('')]),to:z.union([dateString,z.literal('')]),departmentId:id.optional(),branchId:id.optional(),
  cadence:z.enum(['DAILY','WEEKLY']).optional(),
}).strict();

const dayMs=86_400_000;
const asDay=(value:number)=>new Date(value).toISOString().slice(0,10);
function nextExport(now:Date,timezone:string,cadence:string){
  const todayMs=Date.parse(localDate(now,timezone));
  const daily=cadence==='DAILY',days=daily?0:(8-new Date(todayMs).getUTCDay())%7;
  const first=zonedMinute(asDay(todayMs+days*dayMs),9*60,timezone);
  return first>now?first:zonedMinute(asDay(todayMs+(days+(daily?1:7))*dayMs),9*60,timezone);
}

export async function reportPreferences(db:Database,ctx:Context,method:string,key:string|undefined,body:unknown){
  const tenantId=tenant(ctx);
  if(ctx.session.proxyParentSessionId)throw new ForbiddenException('Manage report preferences from your own workspace account.');
  await requireReportsAccess(db,ctx);
  requirePermission(ctx,'reports','EXPORT');
  const owner={tenantId,userId:ctx.user.id};
  if(method==='GET'&&!key)return {items:await db.reportPreference.findMany({where:owner,orderBy:{createdAt:'desc'}})};
  if(method==='DELETE'&&key){
    if(!(await db.reportPreference.deleteMany({where:{...owner,id:id.parse(key)}})).count)throw new NotFoundException('Saved report not found.');
    return {ok:true};
  }
  if(method!=='POST'||key)throw new NotFoundException();
  const {name,report,cadence,...filters}=preference.parse(body);
  requirePermission(ctx,reports[report],'EXPORT');
  if(filters.from&&filters.to&&filters.from>filters.to)throw new BadRequestException('From date must precede To date.');
  if(report==='candidates'&&filters.branchId)throw new BadRequestException('Clear the branch filter for recruitment reports.');
  const [company,department,branch]=await Promise.all([
    db.tenant.findUniqueOrThrow({where:{id:tenantId},select:{plan:true,timezone:true}}),
    filters.departmentId?db.department.findFirst({where:{tenantId,id:filters.departmentId},select:{id:true}}):true,
    filters.branchId?db.branch.findFirst({where:{tenantId,id:filters.branchId},select:{id:true}}):true,
  ]);
  if(!department||!branch)throw new BadRequestException('Choose an active workspace filter.');
  if(!planAllowsResource(company.plan,reports[report]))throw new ForbiddenException('This report is unavailable on your plan.');
  return db.$transaction(async tx=>{
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'report-preferences:'+ctx.user.id}))`;
    if(await tx.reportPreference.count({where:owner})>=30)throw new BadRequestException('Remove a saved report before adding another.');
    return tx.reportPreference.create({data:{...owner,name,report,filters,cadence,nextAt:cadence?nextExport(new Date(),company.timezone,cadence):null}});
  });
}

export async function advanceReportSchedules(db:Database,now=new Date()){
  const due=await db.reportPreference.findMany({
    where:{nextAt:{lte:now}},orderBy:{nextAt:'asc'},take:50,include:{tenant:true,user:{include:{role:true}}},
  });
  for(const row of due){
    const resource=reports[row.report as keyof typeof reports],company=row.tenant,user=row.user;
    const eligible=resource&&user.active&&!user.mustChangePassword&&user.tenantId===row.tenantId&&user.role.scope==='TENANT'
      &&coreCompanyAccess(company)&&!billingLimited(company,now)&&planAllowsResource(company.plan,'reports')
      &&hasPermission(user.role.permissions,'reports','EXPORT')&&hasPermission(user.role.permissions,resource,'EXPORT')
      &&(await reportsAccess(db,{tenantId:row.tenantId,user,session:{},ip:'scheduled-report'})).available;
    const lastTo=Date.parse(localDate(row.nextAt!,company.timezone))-dayMs;
    const lastFrom=new Date(lastTo-(row.cadence==='WEEKLY'?6:0)*dayMs);
    await db.$transaction(async tx=>{
      const updated=await tx.reportPreference.updateMany({
        where:{id:row.id,nextAt:row.nextAt},
        data:{nextAt:nextExport(now,company.timezone,row.cadence!),...(eligible?{lastFrom,lastTo:new Date(lastTo)}:{})},
      });
      if(updated.count&&eligible)await tx.notification.create({data:{
        tenantId:row.tenantId,userId:row.userId,title:'Scheduled report ready',
        message:`${row.name} · ${lastFrom.toISOString().slice(0,10)} to ${asDay(lastTo)}`,
      }});
    });
  }
}

export function startReportSchedules(db:Database){
  let inFlight:Promise<void>|undefined;
  const tick=()=>{if(!inFlight)inFlight=advanceReportSchedules(db)
    .catch(()=>console.error(JSON.stringify({event:'report_schedule_failed'})))
    .finally(()=>{inFlight=undefined;});};
  const timer=setInterval(tick,60_000);
  timer.unref();tick();
  return async()=>{clearInterval(timer);await inFlight;};
}
