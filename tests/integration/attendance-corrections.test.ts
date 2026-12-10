import test from 'node:test';
import assert from 'node:assert/strict';
import {embeddedDatabase} from '../helpers/database';
import {seed} from '../../prisma/seed';
import {createApp} from '../../apps/api/src/app';
import {hashPassword} from '../../packages/auth';

test('employees submit missing punches, the reporting manager reviews, and pending work blocks payroll lock',async()=>{
  process.env.NODE_ENV='test';process.env.APP_ORIGINS='http://localhost:3000';
  const fixture=await embeddedDatabase(),db=fixture.db;
  const password='SyntheticCorrection!2026',ownerEmail='correction-owner@example.test';
  await seed(db,{adminEmail:'correction-admin@example.test',adminPassword:password,ownerEmail,ownerPassword:password,companyCode:'PUNCH'});
  const {app,io}=await createApp(db);
  await app.listen(0,'127.0.0.1');
  const base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/';
  type Auth={cookie:string;csrf:string};
  async function call(path:string,method='GET',body?:unknown,auth?:Auth){
    const response=await fetch(base+path,{method,headers:{Origin:'http://localhost:3000','X-PeopleOS-Portal':'TENANT',...(body!==undefined?{'Content-Type':'application/json'}:{}),...(auth?{Cookie:auth.cookie,'X-CSRF-Token':auth.csrf}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
    return {status:response.status,data:await response.json(),response};
  }
  async function login(email:string){
    const r=await call('auth/login','POST',{email,password,companyCode:'PUNCH'});assert.equal(r.status,200,JSON.stringify(r.data));
    return {cookie:r.response.headers.get('set-cookie')!.split(';')[0],csrf:r.data.csrf};
  }
  try{
    const {id:tenantId}=await db.tenant.findUniqueOrThrow({where:{code:'PUNCH'}});
    const shift=await db.shift.create({data:{tenantId,name:'Correction test shift',timezone:'Asia/Kolkata',startMinute:540,endMinute:1020,fullDayMinutes:480,halfDayMinutes:240}});
    const anon=async(code:string,roleCode:string,managerId?:string)=>{
      const email=code.toLowerCase()+'@example.test';
      const e=await db.employee.create({data:{tenantId,shiftId:shift.id,employeeCode:code,firstName:code,lastName:'Fixture',email,joiningDate:new Date('2023-01-01'),managerId}});
      const {id:roleId}=await db.role.findUniqueOrThrow({where:{code:roleCode}});
      await db.user.create({data:{tenantId,employeeId:e.id,roleId,name:e.firstName,email,passwordHash:await hashPassword(password),mustChangePassword:false}});
      return {employee:e,auth:await login(email)};
    };
    const owner=await login(ownerEmail),manager=await anon('PUNCH-MANAGER','MANAGER'),outsider=await anon('PUNCH-OUTSIDE','MANAGER'),worker=await anon('PUNCH-WORKER','EMPLOYEE',manager.employee.id);
    const employeeId=worker.employee.id,date=new Date('2024-02-05'),firstIn=new Date('2024-02-05T03:30:00Z');
    const source=await db.attendancePunch.create({data:{tenantId,employeeId,sourceId:'original-synthetic-test',punchTime:firstIn,punchType:'IN',verificationType:'CARD_DEVICE',rawPayload:{source:'synthetic-test'}}});
    const daily=await db.attendanceDaily.create({data:{tenantId,employeeId,shiftId:shift.id,date,firstIn,status:'MISSING_PUNCH',exceptionCode:'MISSING_PUNCH',scheduledMinutes:480,syncedAt:new Date()}});
    const path='attendance/corrections',query=path+'?month=2024-02',input={attendanceId:daily.id,punchType:'OUT',localTime:'2024-02-05T17:00',reason:'Forgot to check out'};
    assert.equal((await call(query,'GET',undefined,worker.auth)).data.eligible[0]?.id,daily.id);
    assert.equal((await call(path,'POST',input,outsider.auth)).status,404);
    const created=await call(path,'POST',input,worker.auth);
    assert.equal(created.status,200,JSON.stringify(created.data));
    assert.equal((await call(path,'POST',input,worker.auth)).status,409);
    assert.equal((await call(query,'GET',undefined,outsider.auth)).data.pendingCount,0);
    const readiness=await call(query+'&status=PENDING','GET',undefined,owner);
    assert.equal(readiness.status,200,JSON.stringify(readiness.data));
    assert.equal(readiness.data.pendingCount,1);
    assert.equal(readiness.data.items[0].proposedPayableUnits,100);
    const lock=await call('attendance/lock','POST',{month:'2024-02'},owner);
    assert.equal(lock.status,400,JSON.stringify(lock.data));
    assert.match(lock.data.message,/correction request/);
    const decision={id:created.data.id,decision:'APPROVED'};
    assert.equal((await call(path+'/review','POST',decision,worker.auth)).status,403);
    assert.equal((await call(path+'/review','POST',decision,outsider.auth)).status,404);
    const approved=await call(path+'/review','POST',decision,manager.auth);
    assert.equal(approved.status,200,JSON.stringify(approved.data));
    assert.equal((await call(path+'/review','POST',decision,manager.auth)).status,409);
    assert.equal((await db.attendanceDaily.findUniqueOrThrow({where:{id:daily.id}})).payableUnits,100);
    const punches=await db.attendancePunch.findMany({where:{tenantId,employeeId},orderBy:{punchTime:'asc'}});
    assert.deepEqual(punches.map(p=>p.verificationType),['CARD_DEVICE','CORRECTION_APPROVAL']);
    assert.equal(punches[0].id,source.id);
    assert.equal((await call(query,'GET',undefined,owner)).data.pendingCount,0);
    const locked=await call('attendance/lock','POST',{month:'2024-02'},owner);
    assert.equal(locked.status,200,JSON.stringify(locked.data));
    assert.equal((await call(path,'POST',input,worker.auth)).status,409);
  }finally{io.close();await app.close();await fixture.close();}
});
