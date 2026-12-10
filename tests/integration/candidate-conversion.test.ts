import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../../apps/api/src/app';
import {hashPassword} from '../../packages/auth';
import {seed} from '../../prisma/seed';
import {embeddedDatabase} from '../helpers/database';

test('candidate draft conversion is atomic, inactive, idempotent and tenant scoped',async()=>{
  process.env.NODE_ENV='test';
  process.env.APP_ORIGINS='http://localhost:3000';
  const fixture=await embeddedDatabase(),db=fixture.db;
  const password='SyntheticHiring!2026';
  await seed(db,{adminEmail:'hiring-admin@example.test',adminPassword:password,ownerEmail:'hiring-owner@example.test',ownerPassword:password,companyCode:'HIRING'});
  const tid=(await db.tenant.findUniqueOrThrow({where:{code:'HIRING'}})).id;
  const recruiterRole=await db.role.findUniqueOrThrow({where:{code:'RECRUITER'}});
  await db.user.create({data:{tenantId:tid,name:'Recruiter',email:'hiring-recruiter@example.test',passwordHash:await hashPassword(password),roleId:recruiterRole.id,mustChangePassword:false}});
  const department=await db.department.create({data:{tenantId:tid,name:'Engineering',code:'ENG'}});
  const otherTenant=await db.tenant.create({data:{name:'Independent company',code:'HIRING-OTHER'}});
  const otherJob=await db.job.create({data:{tenantId:otherTenant.id,title:'Analyst',location:'Remote',description:''}});
  const foreign=await db.candidate.create({data:{tenantId:otherTenant.id,jobId:otherJob.id,stage:'HIRED',name:'Foreign Candidate',email:'foreign-hire@example.test'}});
  const {app,io}=await createApp(db);
  await app.listen(0,'127.0.0.1');
  const base=`http://127.0.0.1:${app.getHttpServer().address().port}/api/`;
  type Auth={cookie:string;csrf:string};
  async function api(path:string,method='GET',body?:unknown,auth?:Auth){
    const response=await fetch(base+path,{method,headers:{Origin:'http://localhost:3000','X-PeopleOS-Portal':'TENANT',...(body===undefined?{}:{'Content-Type':'application/json'}),...(auth?{Cookie:auth.cookie,'X-CSRF-Token':auth.csrf}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:response.status,body:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function login(email:string){
    const response=await api('auth/login','POST',{email,password,companyCode:'HIRING'});
    assert.equal(response.status,200,JSON.stringify(response.body));
    return {cookie:response.cookie!,csrf:response.body.csrf};
  }
  try{
    const owner=await login('hiring-owner@example.test'),recruiter=await login('hiring-recruiter@example.test');
    const job=await api('jobs','POST',{title:'Engineer',location:'Remote',departmentId:department.id},owner);
    assert.equal(job.status,200,JSON.stringify(job.body));
    const candidateInput={jobId:job.body.id,stage:'OFFER',name:'Asha Patel',email:'asha.hire@example.test',phone:'9000000123'};
    const candidate=await api('candidates','POST',candidateInput,owner);
    assert.equal(candidate.status,200,JSON.stringify(candidate.body));
    const candidatePath=`candidates/${candidate.body.id}`,endpoint=candidatePath+'/employee-draft';
    const input={employeeCode:'ENG-42',firstName:'Asha',lastName:'Patel',email:candidateInput.email,phone:candidateInput.phone,joiningDate:'2027-01-05',employmentType:'FULL_TIME'};
    const pending={...input,expectedUpdatedAt:candidate.body.updatedAt};
    assert.equal((await api(endpoint,'POST',pending,recruiter)).status,403);
    assert.equal((await api(`candidates/${foreign.id}/employee-draft`,'POST',pending,owner)).status,404);
    assert.equal((await api(endpoint,'POST',pending,owner)).status,409);
    assert.equal(await db.employee.count({where:{tenantId:tid,email:input.email}}),0);
    const hired=await api(candidatePath,'PATCH',{...candidateInput,stage:'HIRED'},owner);
    assert.equal(hired.status,200,JSON.stringify(hired.body));
    assert.equal((await api(endpoint,'POST',{...pending,expectedUpdatedAt:'2020-01-01T00:00:00.000Z'},owner)).status,409);
    const confirmed={...input,expectedUpdatedAt:hired.body.updatedAt};
    assert.equal((await api(endpoint,'POST',{...confirmed,status:'ACTIVE'},owner)).status,400);
    const outboxBefore=await db.outbox.count({where:{tenantId:tid}});
    const first=await api(endpoint,'POST',confirmed,owner);
    assert.equal(first.status,200,JSON.stringify(first.body));
    assert.equal(first.body.employee.status,'INACTIVE');
    assert.equal(first.body.checklistTasks,5);
    const replay=await api(endpoint,'POST',confirmed,owner);
    assert.equal(replay.status,200,JSON.stringify(replay.body));
    assert.equal(replay.body.alreadyConverted,true);
    assert.equal(replay.body.employee.id,first.body.employee.id);
    assert.equal(await db.outbox.count({where:{tenantId:tid}}),outboxBefore);
    assert.equal(await db.user.count({where:{tenantId:tid,email:input.email}}),0);
    const result=await api(`employees/${first.body.employee.id}`,'GET',undefined,owner);
    assert.equal(result.status,200,JSON.stringify(result.body));
    assert.equal(result.body.firstName,input.firstName);
    assert.equal(result.body.email,input.email);
    assert.equal(result.body.phone,input.phone);
    assert.equal(result.body.departmentId,department.id);
    const tasks=await api(`employees/${result.body.id}/tasks`,'GET',undefined,owner);
    assert.equal(tasks.status,200,JSON.stringify(tasks.body));
    assert.equal(tasks.body.items.length,5);
    assert(tasks.body.items.every((task:{kind:string;completed:boolean})=>task.kind==='JOINING'&&!task.completed));
    const visible=await api('candidates','GET',undefined,recruiter);
    const linked=visible.body.items.find((row:{id:string})=>row.id===candidate.body.id);
    assert.equal(linked.converted,true);
    assert.equal(linked.convertedEmployeeId,undefined);
    assert.equal((await api(candidatePath,'DELETE',undefined,owner)).status,409);
    const duplicate=await api('candidates','POST',{...candidateInput,stage:'HIRED'},owner);
    assert.equal(duplicate.status,200,JSON.stringify(duplicate.body));
    assert.equal((await api(`candidates/${duplicate.body.id}/employee-draft`,'POST',{...input,employeeCode:'ENG-43',expectedUpdatedAt:duplicate.body.updatedAt},owner)).status,409);
    assert.equal(await db.employee.count({where:{tenantId:tid,email:input.email}}),1);
  }finally{
    await new Promise<void>(resolve=>io.close(()=>resolve()));
    await app.close();
    await fixture.close();
  }
});
