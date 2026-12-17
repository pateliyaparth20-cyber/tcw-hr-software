import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {embeddedDatabase} from '../helpers/database';
import {leavePageQuery,pagedLeaveRequests} from '../../apps/api/src/leave-requests-page';

test('Time Off pages search old requests, preserves totals, and excludes out-of-scope rows',async()=>{
 const {db,close}=await embeddedDatabase();
 try{
  const tenant=await db.tenant.create({data:{name:'Team One',code:'LEAVE01'}});
  const other=await db.tenant.create({data:{name:'Team Two',code:'LEAVE02'}});
  const employee=async(tenantId:string,firstName:string,lastName:string)=>db.employee.create({data:{
   tenantId,firstName,lastName,employeeCode:randomUUID(),email:randomUUID()+'@example.test',joiningDate:new Date('2020-01-01')
  }});
  const person=await employee(tenant.id,'Ada','Patel'),assigned=await employee(tenant.id,'Assigned','Person'),outside=await employee(other.id,'Ada','Patel');
  const type=await db.leaveType.create({data:{tenantId:tenant.id,name:'Personal Leave',annualDays:10}});
  const request=(employeeId:string,tenantId:string,reason:string,day:string,created:string,status='APPROVED')=>({
   employeeId,tenantId,reason,startDate:new Date(day),endDate:new Date(day),createdAt:new Date(created),leaveTypeId:type.id,days:1,status
  });
  const old=await db.leaveRequest.create({data:request(person.id,tenant.id,'Older than 500%','2022-01-01','2022-01-01')});
  await db.leaveRequest.createMany({data:Array.from({length:505},(_,i)=>request(person.id,tenant.id,'New request',new Date(Date.UTC(2025,0,1+i)).toISOString(),'2026-01-01'))});
  const route=await db.leaveRequest.create({data:request(assigned.id,tenant.id,'Routed','2026-04-01','2026-04-01','PENDING')});
  const closed=await db.leaveRequest.create({data:request(assigned.id,tenant.id,'Routed closed','2024-01-01','2024-01-01')});
  const foreignType=await db.leaveType.create({data:{tenantId:other.id,name:'Personal Leave',annualDays:10}});
  const foreign=await db.leaveRequest.create({data:{...request(outside.id,other.id,'Older than 500%','2020-01-01','2020-01-01','PENDING'),leaveTypeId:foreignType.id}});
  const query=(values:Record<string,unknown>)=>pagedLeaveRequests(db,tenant.id,[person.id],[route.id,closed.id,foreign.id],leavePageQuery.parse({pagination:'v1',...values}));
  const newest=await query({page:1});
  const next=await query({page:2});
  assert.equal(newest.paging.filteredTotal,507);assert.equal(newest.list.length,10);
  assert.equal(newest.list[0].id,route.id);
  assert.equal(new Set([...newest.list,...next.list].map(r=>r.id)).size,20);
  assert.deepEqual(newest.paging.years,['2026','2025','2022']);
  const last=await query({page:900});assert.equal(last.paging.page,51);assert.equal(last.list.at(-1)?.id,old.id);
  const oldMatch=await query({year:'2022',search:'ada patel',status:'APPROVED',leaveTypeId:type.id});
  assert.deepEqual(oldMatch.list.map(r=>r.id),[old.id]);
  assert.equal(oldMatch.summary.reduce((n,r)=>n+r._count._all,0),507);
  assert.equal((await query({search:'older than 500%'})).paging.filteredTotal,1);
  assert.equal((await query({search:'%'})).paging.filteredTotal,1);
  assert.equal((await query({search:'routed'})).paging.filteredTotal,1);
  assert.equal((await query({sort:'START'})).list[0].id,old.id);
  assert.equal((await query({year:'2021'})).paging.filteredTotal,0);
  assert.equal(leavePageQuery.safeParse({pagination:'v1',pageSize:101}).success,false);
 }finally{await close();}
});