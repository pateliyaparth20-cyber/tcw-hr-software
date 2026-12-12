import {BadRequestException,ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import type {PayrollStatutoryFilingEvent,Prisma} from '@prisma/client';
import {z} from 'zod';
import type {Database} from '../../../packages/database';
import {restrictedRoles} from '../../../packages/permissions';
import {toXlsx} from '../../../packages/reporting-engine';
import {audit,requirePermission,tenant,type Context} from './context';
import {lockPayrollRun} from './payroll-lock';

const labels={
 pf:{'Employee EPF':'DEDUCTION:Provident Fund','Employer EPF':'EMPLOYER:Employer PF','Employer EPS':'EMPLOYER:Employer EPS'},
 esi:{'Employee ESI':'DEDUCTION:Employee State Insurance','Employer ESI':'EMPLOYER:Employer ESI'},
 pt:{'Employee PT':'DEDUCTION:Professional Tax'},
 tds:{'Salary TDS':'DEDUCTION:Tax Deducted at Source'},
} as const;
const authoritySchema=z.enum(['pf','esi','pt','tds']);
type Authority=z.infer<typeof authoritySchema>;
const reference=z.string().trim().max(100).regex(/^(?:[a-z0-9][a-z0-9._:/#-]{0,99})?$/i).transform(value=>value||null);
const filingInput=z.object({
 authority:authoritySchema,
 scopeLabel:z.string().trim().min(1).max(64).regex(/^[\p{L}\p{N}][\p{L}\p{N} ._,()/-]*$/u),
 filingReference:reference,
 paymentReference:reference,
 expectedVersion:z.string().uuid().nullable(),
 expectedFinalizedAt:z.iso.datetime(),
 confirm:z.literal(true)
}).strict();
const maxFilingScopes=64;

type SavedItem={employeeCode:string;employeeName:string;components:unknown};
export function statutoryReviewRows(items:readonly SavedItem[],authority:Authority,month:string,finalizedAt:Date){
 const matchedLabels=Object.entries(labels[authority]);
 const reviewType={pf:'EPFO',esi:'ESIC',pt:'Professional Tax',tds:'Monthly Salary TDS Support — Not Form 138 / 24Q'}[authority];
 const rows=items.map(item=>{
  const components=Array.isArray(item.components)?item.components.filter(c=>c&&typeof c==='object'&&!Array.isArray(c)):[];
  const snapshot=components.filter(c=>c.type==='SETTINGS_SNAPSHOT'&&c.name==='Payroll rules');
  const snapshotId=snapshot.length===1&&typeof snapshot[0].settingsId==='string'?snapshot[0].settingsId.trim():'';
  const amounts:Record<string,number|null>={};
  const flags:string[]=[];
  for(const [column,key] of matchedLabels){
   const lines=components.filter(c=>c.type+':'+c.name===key);
   const value=lines[0]?.amount;
   amounts[column]=null;
   if(!snapshotId)continue;
   if(!lines.length)continue;
   if(lines.length!==1||typeof value!=='number'||!Number.isSafeInteger(value)||value<0){flags.push(column);continue;}
   amounts[column]=value;
  }
  return {
   'Use':'Internal Review Only — Not A Government Upload',
   'Authority / Review':reviewType,
   'Payroll Month':month,
   'Payroll Finalized At (UTC)':finalizedAt.toISOString(),
   'Employee Code':item.employeeCode,
   'Employee Name':item.employeeName,
   'Saved Payroll Rule ID':snapshotId||null,
   ...Object.fromEntries(Object.entries(amounts).map(([column,amount])=>[column+' (Minor Units)',amount])),
   'Review Note':!snapshotId?'Missing or ambiguous payroll rule snapshot; amounts omitted.':flags.length?'Invalid or duplicate lines omitted: '+flags.join(', '):Object.values(amounts).every(v=>v===null)?'No matching saved lines; not a determination that nothing is due.':'Matched saved payroll labels only; blank means not identified.',
  };
 });
 const columns=['Use','Authority / Review','Payroll Month','Payroll Finalized At (UTC)','Employee Code','Employee Name','Saved Payroll Rule ID',...matchedLabels.map(([column])=>column+' (Minor Units)'),'Review Note'];
 return {rows,columns};
}

function access(ctx:Context,permission:'VIEW'|'APPROVE'|'EXPORT'){
 const tenantId=tenant(ctx);
 if(restrictedRoles.has(ctx.user.role.code)||ctx.session.proxyParentSessionId)throw new ForbiddenException();
 requirePermission(ctx,'payroll','VIEW');
 if(permission!=='VIEW')requirePermission(ctx,'payroll',permission);
 return tenantId;
}
async function finalizedRun(tx:Prisma.TransactionClient,tenantId:string,runId:string){
 await lockPayrollRun(tx,tenantId,runId);
 const run=await tx.payrollRun.findFirst({where:{tenantId,id:runId},select:{id:true,month:true,lockedAt:true,status:true}});
 if(!run)throw new NotFoundException('Payroll run not found.');
 if(run.status!=='LOCKED'||!run.lockedAt)throw new ConflictException('Finalize this payroll month before reviewing statutory records.');
 return {...run,lockedAt:run.lockedAt};
}
function filingRecord(event:PayrollStatutoryFilingEvent,run:{id:string;lockedAt:Date}){
 return {id:event.id,authority:event.authority,scopeLabel:event.scopeLabel,revision:event.revision,recordedAt:event.createdAt,filingReference:event.filingReference,paymentReference:event.paymentReference,priorFinalization:event.runId!==run.id||event.finalizedAt.getTime()!==run.lockedAt.getTime()};
}

export async function statutoryFilingTracker(db:Database,ctx:Context,runId:string){
 const tenantId=access(ctx,'VIEW');
 return db.$transaction(async tx=>{
  const run=await finalizedRun(tx,tenantId,runId);
  const where={tenantId,month:run.month};
  const [groups,history]=await Promise.all([
   tx.payrollStatutoryFilingEvent.groupBy({where,by:['authority','scopeKey'],_max:{revision:true}}),
   tx.payrollStatutoryFilingEvent.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],take:20}),
  ]);
  const latest=groups.length?await tx.payrollStatutoryFilingEvent.findMany({
   where:{...where,OR:groups.map(group=>({authority:group.authority,scopeKey:group.scopeKey,revision:group._max.revision!}))},
   orderBy:[{authority:'asc'},{scopeKey:'asc'}],
  }):[];
  return {month:run.month,finalizedAt:run.lockedAt,entries:latest.map(e=>filingRecord(e,run)),history:history.map(e=>filingRecord(e,run))};
 });
}

export async function saveStatutoryFiling(db:Database,ctx:Context,runId:string,raw:unknown){
 const tenantId=access(ctx,'APPROVE');
 const input=filingInput.parse(raw);
 const scopeLabel=input.scopeLabel.replace(/\s+/g,' ');
 const scopeKey=scopeLabel.normalize('NFKC').toLowerCase();
 return db.$transaction(async tx=>{
  const run=await finalizedRun(tx,tenantId,runId);
  if(run.lockedAt.toISOString()!==input.expectedFinalizedAt)throw new ConflictException('Payroll was finalized again. Refresh and review the current payroll before saving.');
  const where={tenantId,month:run.month,authority:input.authority,scopeKey};
  const before=await tx.payrollStatutoryFilingEvent.findFirst({where,orderBy:{revision:'desc'}});
  if((before?.id??null)!==input.expectedVersion)throw new ConflictException('Filing reference changed. Refresh before saving.');
  if(!before){
   if(!input.filingReference&&!input.paymentReference)throw new BadRequestException('Enter an external filing or payment reference.');
   const scopes=await tx.payrollStatutoryFilingEvent.findMany({where:{tenantId,month:run.month,revision:1},select:{id:true},take:maxFilingScopes});
   if(scopes.length===maxFilingScopes)throw new BadRequestException('This payroll month has reached the filing tracker limit.');
  }
  if(before&&before.runId===run.id&&before.finalizedAt.getTime()===run.lockedAt.getTime()&&before.filingReference===input.filingReference&&before.paymentReference===input.paymentReference)return filingRecord(before,run);
  const event=await tx.payrollStatutoryFilingEvent.create({data:{...where,runId:run.id,finalizedAt:run.lockedAt,scopeLabel:before?.scopeLabel??scopeLabel,filingReference:input.filingReference,paymentReference:input.paymentReference,revision:(before?.revision??0)+1,recordedBy:ctx.user.id}});
  // References stay in the payroll-only table, not in company-wide audit feeds.
  await audit(tx,ctx,'PAYROLL_STATUTORY_TRACKER_UPDATED','payroll',run.id,undefined,{month:run.month,authority:input.authority,eventId:event.id,revision:event.revision});
  return filingRecord(event,run);
 });
}

export async function statutoryReviewExport(db:Database,ctx:Context,runId:string,rawAuthority:unknown){
 const tenantId=access(ctx,'EXPORT');
 const authority=authoritySchema.parse(rawAuthority);
 const {month,lockedAt,items}=await db.$transaction(async tx=>{
  const run=await finalizedRun(tx,tenantId,runId);
  const items=await tx.payrollItem.findMany({where:{tenantId,runId},select:{employeeCode:true,employeeName:true,components:true},orderBy:[{employeeCode:'asc'},{id:'asc'}]});
  return {...run,items};
 });
 const {rows,columns}=statutoryReviewRows(items,authority,month,lockedAt);
 return {filename:`statutory-review-only-${authority}-${month}.xlsx`,bytes:toXlsx(rows,'Internal Review Only',columns)};
}
