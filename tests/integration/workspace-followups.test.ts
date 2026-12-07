import test from 'node:test';
import assert from 'node:assert/strict';
import {embeddedDatabase} from '../helpers/database';
import {roleDefinitions} from '../../packages/permissions';
import {PeopleOperations} from '../../apps/api/src/people-operations';
import {FilesService} from '../../apps/api/src/files';
import {advanceReportSchedules, reportPreferences} from '../../apps/api/src/report-preferences';
import {emailDeliveryMetrics, trackedOtpEmail} from '../../apps/api/src/email-delivery-metrics';

test('workspace follow-ups enforce team, document, and report ownership',async()=>{
  const f=await embeddedDatabase(),db=f.db;
  const maintenance=process.env.REPORTS_MAINTENANCE;
  process.env.REPORTS_MAINTENANCE='false';
  try{
    const company=await db.tenant.create({data:{name:'Follow-up fixture',code:'FOLLOWUP',plan:'ENTERPRISE',status:'ACTIVE'}});
    const tid=company.id;
    const employee=(code:string,managerId?:string)=>db.employee.create({data:{
      tenantId:tid,employeeCode:code,email:code+'@example.test',firstName:code,lastName:'Fixture',joiningDate:new Date('2025-01-01'),managerId,
    }});
    const manager=await employee('Manager'),assigned=await employee('Assigned',manager.id),unassigned=await employee('Unassigned');
    const actor=async(code:string,email:string,employeeId?:string)=>{
      const definition=roleDefinitions.find(row=>row.code===code)!;
      const role=await db.role.upsert({where:{code},create:definition,update:{}});
      const user=await db.user.create({data:{tenantId:tid,roleId:role.id,email,name:email,passwordHash:'unused-test',employeeId}});
      return {tenantId:tid,user:{...user,role},session:{},planName:'ENTERPRISE',ip:'127.0.0.1'};
    };
    const hr=await actor('HR_ADMIN','hr@example.test'),lead=await actor('MANAGER','lead@example.test',manager.id);
    const worker=await actor('EMPLOYEE','assigned@example.test',assigned.id),other=await actor('EMPLOYEE','unassigned@example.test',unassigned.id);
    const leaveType=await db.leaveType.create({data:{tenantId:tid,name:'Fixture leave',annualDays:12}});
    for(const person of [assigned,unassigned])await db.leaveRequest.create({data:{
      tenantId:tid,employeeId:person.id,leaveTypeId:leaveType.id,days:1,
      startDate:new Date('2026-12-15'),endDate:new Date('2026-12-15'),reason:'Fixture',
    }});
    const ops=new PeopleOperations(db);
    assert.equal((await ops.pending(hr)).items.length,2);
    const queue=(await ops.pending(lead)).items;
    assert.equal(queue.length,1);
    assert.equal(queue[0].employee,'Assigned Fixture');
    assert.equal(queue[0].responsibility,'Manager Fixture');
    await assert.rejects(()=>ops.pending(worker));

    const file=await db.document.create({data:{
      tenantId:tid,employeeId:assigned.id,title:'Policy',category:'Policy',objectKey:tid+'/test',
      fileName:'policy.pdf',mimeType:'application/pdf',size:25,
    }});
    const files=new FilesService(db);
    await assert.rejects(()=>files.acknowledge(other,file.id),/not found/i);
    await assert.rejects(()=>files.acknowledge(hr,file.id),/assigned employee/);
    const first=await files.acknowledge(worker,file.id);
    assert.ok(first.acknowledgedAt);
    assert.equal(+(await files.acknowledge(worker,file.id)).acknowledgedAt!,+first.acknowledgedAt);
    assert.equal((await files.list(hr)).items[0].id,file.id);
    assert.ok((await files.list(hr)).items[0].acknowledgedAt);
    assert.equal((await files.list(other)).items.length,0);

    const report=await reportPreferences(db,hr,'POST',undefined,{
      name:'Weekly attendance',report:'attendance',from:'2026-12-01',to:'2026-12-06',cadence:'WEEKLY',
    });
    assert.ok('id' in report&&report.nextAt);
    await assert.rejects(()=>reportPreferences(db,worker,'GET',undefined,{}));
    const secondHr=await actor('HR_ADMIN','second-hr@example.test');
    await assert.rejects(()=>reportPreferences(db,secondHr,'DELETE',report.id,{}),/not found/i);
    const due=new Date('2026-12-07T03:30:00Z');
    await db.reportPreference.update({where:{id:report.id},data:{nextAt:due}});
    await advanceReportSchedules(db,due);
    await advanceReportSchedules(db,due);
    const updated=await db.reportPreference.findUniqueOrThrow({where:{id:report.id}});
    assert.equal(updated.nextAt?.toISOString(),'2026-12-14T03:30:00.000Z');
    assert.equal(updated.lastFrom?.toISOString(),'2026-11-30T00:00:00.000Z');
    assert.equal(updated.lastTo?.toISOString(),'2026-12-06T00:00:00.000Z');
    assert.equal(await db.notification.count({where:{tenantId:tid,userId:hr.user.id,title:'Scheduled report ready'}}),1);
    await db.user.update({where:{id:hr.user.id},data:{active:false}});
    await advanceReportSchedules(db,updated.nextAt!);
    assert.equal(await db.notification.count({where:{tenantId:tid,userId:hr.user.id,title:'Scheduled report ready'}}),1);

    assert.equal(await trackedOtpEmail(db,async()=>true),true);
    await assert.rejects(()=>trackedOtpEmail(db,async()=>{throw new Error('provider unavailable');}),/provider unavailable/);
    const metrics=await emailDeliveryMetrics(db);
    assert.equal(metrics.otpAccepted,1);
    assert.equal(metrics.otpFailed,1);
  }finally{
    if(maintenance===undefined)delete process.env.REPORTS_MAINTENANCE;else process.env.REPORTS_MAINTENANCE=maintenance;
    await f.close();
  }
});
