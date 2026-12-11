import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {embeddedDatabase} from '../helpers/database';
import {createApp} from '../../apps/api/src/app';
import {remindBranchApprovals} from '../../apps/api/src/branch-approvals';
import {roleDefinitions} from '../../packages/permissions';
import {digest} from '../../packages/auth';
import {localDate} from '../../packages/attendance-engine';

test('branch rules assign new leave and corrections, preserve existing pending work and remind only the assigned reviewer',async()=>{
 process.env.APP_ORIGINS='http://localhost:3000';
 const fixture=await embeddedDatabase(),db=fixture.db;
 const {app,io}=await createApp(db);
 await app.listen(0,'127.0.0.1');
 try{
  const tz='Asia/Kolkata',tenant=await db.tenant.create({data:{name:'Approval QA',code:'APPROVALQA',status:'ACTIVE',timezone:tz,plan:'ENTERPRISE'}});
  const foreign=await db.tenant.create({data:{name:'Other company',code:'OTHERQA',status:'ACTIVE',timezone:tz,plan:'ENTERPRISE'}});
  const tid=tenant.id;
  const roles=new Map((await Promise.all(roleDefinitions.filter(r=>['HR_ADMIN','EMPLOYEE','MANAGER'].includes(r.code)).map(data=>db.role.create({data})))).map(r=>[r.code,r.id]));
  const branch=await db.branch.create({data:{tenantId:tid,name:'Fixture Branch',code:'FB'}});
  const shift=await db.shift.create({data:{tenantId:tid,name:'Fixture Shift',timezone:tz,startMinute:540,endMinute:1020,fullDayMinutes:480,halfDayMinutes:240}});
  const type=await db.leaveType.create({data:{tenantId:tid,name:'Vacation',paid:true,annualDays:20}});
  async function account(code:string,role:string,managerId?:string,tenantId=tid){
   const employee=await db.employee.create({data:{tenantId,branchId:tenantId===tid?branch.id:null,shiftId:tenantId===tid?shift.id:null,employeeCode:code,firstName:code,lastName:'Fixture',email:code+'@example.test',joiningDate:new Date('2020-01-01'),managerId}});
   const user=await db.user.create({data:{tenantId,employeeId:employee.id,roleId:roles.get(role)!,name:code,email:code+'@example.test',passwordHash:'unused',mustChangePassword:false}});
   const raw=randomUUID(),csrf='fixture';
   await db.session.create({data:{tenantId,userId:user.id,tokenHash:digest(raw),csrf,expiresAt:new Date(Date.now()+86400000),ip:'127.0.0.1',userAgent:'Fixture'}});
   return {user,employee,cookie:'tcw_hr_session_v2='+raw,csrf};
  }
  const hr=await account('HR','HR_ADMIN'),manager=await account('Manager','MANAGER'),backup=await account('Backup','MANAGER'),outsider=await account('Outsider','MANAGER'),worker=await account('Worker','EMPLOYEE',manager.employee.id),remote=await account('Remote','MANAGER',undefined,foreign.id);
  const base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/';
  async function call(path:string,a:typeof hr,method='GET',data?:unknown){
   const response=await fetch(base+path,{method,headers:{Origin:'http://localhost:3000','X-PeopleOS-Portal':'TENANT',Cookie:a.cookie,'X-CSRF-Token':a.csrf,...(data===undefined?{}:{'Content-Type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)})});
   return {status:response.status,body:await response.json()};
  }
  function ok(r:{status:number;body:any}){assert.equal(r.status,200,JSON.stringify(r.body));return r.body}
  const today=new Date(localDate(new Date(),tz)+'T00:00:00Z');
  const soon=new Date(+today+86400000*(8+(8-today.getUTCDay())%7)),future=soon.toISOString().slice(0,10);
  const old=await db.leaveRequest.create({data:{tenantId:tid,employeeId:worker.employee.id,leaveTypeId:type.id,startDate:new Date('2024-02-01'),endDate:new Date('2024-02-01'),days:1,reason:'Existing synthetic request'}});
  await db.leaveRequest.create({data:{tenantId:tid,employeeId:manager.employee.id,leaveTypeId:type.id,startDate:today,endDate:today,days:1,reason:'Synthetic absence',status:'APPROVED'}});
  assert.equal((await call('branch-approval-rules',worker)).status,403);
  const directory=ok(await call('branch-approval-rules',hr));
  assert.equal(directory.branches[0].id,branch.id);
  assert.ok(directory.reviewers.some((r:any)=>r.id===backup.user.id));
  assert.ok(directory.reviewers.every((r:any)=>![worker.user.id,remote.user.id].includes(r.id)));
  const settings={branchId:branch.id,resource:'leave',primaryUserId:null,backupUserId:backup.user.id,reminderHours:24,expectedUpdatedAt:null};
  assert.equal((await call('branch-approval-rules',hr,'PUT',{...settings,backupUserId:remote.user.id})).status,400);
  const leaveRule=ok(await call('branch-approval-rules',hr,'PUT',settings));
  ok(await call('branch-approval-rules',hr,'PUT',{...settings,resource:'punch-corrections'}));
  assert.equal((await call('branch-approval-rules',hr,'PUT',settings)).status,409);
  const leave=ok(await call('leave',worker,'POST',{employeeId:worker.employee.id,leaveTypeId:type.id,startDate:future,endDate:future,reason:'Synthetic new leave'}));
  const assignments=await db.branchApprovalAssignment.findMany({where:{tenantId:tid,resource:'leave'}});
  assert.equal(assignments.length,1);
  assert.equal(assignments[0].requestId,leave.id);assert.equal(assignments[0].assigneeUserId,backup.user.id);assert.equal(assignments[0].source,'BACKUP');
  assert.equal((await call('leave/'+leave.id+'/review',manager,'POST',{decision:'APPROVED'})).status,403);
  assert.equal((await call('leave/'+leave.id+'/review',backup,'POST',{decision:'APPROVED'})).status,200);
  const day=new Date('2024-03-05'),inTime=new Date('2024-03-05T03:30:00Z');
  const record=await db.attendanceDaily.create({data:{tenantId:tid,employeeId:worker.employee.id,shiftId:shift.id,date:day,firstIn:inTime,status:'MISSING_PUNCH',exceptionCode:'MISSING_PUNCH',scheduledMinutes:480,syncedAt:new Date()}});
  await db.attendancePunch.create({data:{tenantId:tid,employeeId:worker.employee.id,sourceId:'synthetic-in',punchTime:inTime,punchType:'IN',verificationType:'CARD_DEVICE',rawPayload:{}}});
  const correction=ok(await call('attendance/corrections',worker,'POST',{attendanceId:record.id,punchType:'OUT',localTime:'2024-03-05T17:00',reason:'Synthetic correction'}));
  const path='attendance/corrections?month=2024-03',visible=ok(await call(path,backup));
  assert.equal(visible.items[0]?.id,correction.id);assert.equal(visible.items[0]?.canApprove,true);
  assert.equal(ok(await call(path,outsider)).items.length,0);
  assert.equal(ok(await call(path,manager)).items[0]?.canApprove,false);
  assert.equal((await call('attendance/corrections/review',hr,'POST',{id:correction.id,decision:'APPROVED'})).status,403);
  await remindBranchApprovals(db,new Date(Date.now()+25*3600000));
  await remindBranchApprovals(db,new Date(Date.now()+26*3600000));
  assert.equal(await db.notification.count({where:{tenantId:tid,title:'Approval reminder',userId:backup.user.id}}),1);
  assert.equal(await db.notification.count({where:{tenantId:tid,title:'Approval reminder'}}),1);
  ok(await call('attendance/corrections/review',backup,'POST',{id:correction.id,decision:'APPROVED'}));
  assert.equal((await db.attendanceCorrectionRequest.findUniqueOrThrow({where:{id:correction.id}})).status,'APPROVED');
  assert.equal((await db.leaveRequest.findUniqueOrThrow({where:{id:old.id}})).status,'PENDING');
  // Branch routing does not bypass the existing second approval stage.
  ok(await call('approval-policies',hr,'POST',{resource:'leave',mode:'MANAGER_HR'}));
  const second=new Date(+soon+7*86400000).toISOString().slice(0,10);
  const chained=ok(await call('leave',worker,'POST',{employeeId:worker.employee.id,leaveTypeId:type.id,startDate:second,endDate:second,reason:'Synthetic HR stage test'}));
  assert.equal(ok(await call('leave/'+chained.id+'/review',backup,'POST',{decision:'APPROVED'})).status,'PENDING');
  const hrRoute=await db.branchApprovalAssignment.findFirstOrThrow({where:{tenantId:tid,requestId:chained.id}});
  assert.equal(hrRoute.source,'HR_QUEUE');assert.equal(hrRoute.status,'PENDING');assert.equal(hrRoute.assigneeUserId,null);
  assert.equal((await call('leave/'+chained.id+'/review',backup,'POST',{decision:'APPROVED'})).status,403);
  await remindBranchApprovals(db,new Date(Date.now()+25*3600000));
  assert.equal(await db.notification.count({where:{tenantId:tid,title:'Approval reminder',userId:hr.user.id}}),1);
  assert.equal(ok(await call('leave/'+chained.id+'/review',hr,'POST',{decision:'APPROVED'})).status,'APPROVED');
  ok(await call('branch-approval-rules/'+leaveRule.id,hr,'DELETE',{expectedUpdatedAt:leaveRule.updatedAt}));
 }finally{io.close();await app.close();await fixture.close();}
});
