import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../../apps/api/src/app';
import {hashPassword} from '../../packages/auth';
import {seed} from '../../prisma/seed';
import {embeddedDatabase} from '../helpers/database';

test('employee form reads only central data for the current company and persists validated create and edit',async()=>{
 process.env.NODE_ENV='test';
 process.env.APP_ORIGINS='http://localhost:3000';
 const fixture=await embeddedDatabase(),{db}=fixture;
 const password='SyntheticEmployee!2026';
 await seed(db,{adminEmail:'form-admin@example.test',adminPassword:password,ownerEmail:'form-owner@example.test',ownerPassword:password,companyCode:'EMPFORM'});
 const tid=(await db.tenant.findUniqueOrThrow({where:{code:'EMPFORM'}})).id;
 const another=await db.tenant.create({data:{code:'EMPFORM-OTHER',name:'Independent Company'}});
 const [dep,des,loc,foreignDesignation,foreignLocation]=await Promise.all([
  db.department.create({data:{tenantId:tid,name:'Engineering',code:'ENG'}}),
  db.designation.create({data:{tenantId:tid,name:'Software Engineer',code:'SWE'}}),
  db.location.create({data:{tenantId:tid,name:'Ahmedabad office',code:'AMD'}}),
  db.designation.create({data:{tenantId:another.id,name:'Unrelated Designation',code:'UD'}}),
  db.location.create({data:{tenantId:another.id,name:'Foreign office',code:'FO'}})
 ]);
 const role=await db.role.findUniqueOrThrow({where:{code:'EMPLOYEE'}});
 await db.user.create({data:{tenantId:tid,name:'Restricted User',email:'no-access@example.test',passwordHash:await hashPassword(password),roleId:role.id}});
 const {app,io}=await createApp(db);
 await app.listen(0,'127.0.0.1');
 const base=`http://127.0.0.1:${app.getHttpServer().address().port}/api/`;
 type Auth={cookie:string;csrf:string};
 async function api(path:string,method='GET',body?:unknown,auth?:Auth){
  const r=await fetch(base+path,{method,headers:{Origin:'http://localhost:3000','X-PeopleOS-Portal':'TENANT',...(body===undefined?{}:{'Content-Type':'application/json'}),...(auth?{Cookie:auth.cookie,'X-CSRF-Token':auth.csrf}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};
 }
 async function login(email:string){const r=await api('auth/login','POST',{email,password,companyCode:'EMPFORM'});assert.equal(r.status,200,JSON.stringify(r.data));return {cookie:r.cookie!,csrf:r.data.csrf};}
 try{
  const auth=await login('form-owner@example.test'),restricted=await login('no-access@example.test');
  assert.equal((await api('employees/form-options')).status,401);
  assert.equal((await api('employees/form-options','GET',undefined,restricted)).status,403);
  const choices=await api('employees/form-options','GET',undefined,auth);
  assert.equal(choices.status,200,JSON.stringify(choices.data));
  assert(choices.data.designations.some((x:{id:string})=>x.id===des.id));
  assert(choices.data.locations.some((x:{id:string})=>x.id===loc.id));
  assert(!choices.data.designations.some((x:{id:string})=>x.id===foreignDesignation.id));
  assert(!choices.data.locations.some((x:{id:string})=>x.id===foreignLocation.id));
  assert(choices.data.managers.every((entry:object)=>Object.keys(entry).sort().join(',')==='id,name'));
  const body={employeeCode:'ENG-01',firstName:'Riya',lastName:'Fixture',email:'employee-form@example.test',phone:'9000000123',departmentId:dep.id,designation:des.name.toLowerCase(),joiningDate:'2026-12-10',employmentType:'FULL_TIME',personal:{workLocation:loc.name.toLowerCase()}};
  const denied=await api('employees','POST',{...body,designation:foreignDesignation.name,personal:{workLocation:foreignLocation.name}},auth);
  assert.equal(denied.status,400,JSON.stringify(denied.data));
  assert.equal(await db.employee.count({where:{tenantId:tid,email:body.email}}),0);
  const created=await api('employees','POST',body,auth);
  assert.equal(created.status,200,JSON.stringify(created.data));
  assert.equal(created.data.designation,des.name);
  assert.equal(created.data.personal.workLocation,loc.name);
  const endpoint='employees/'+created.data.id;
  await db.employee.create({data:{tenantId:tid,employeeCode:'DUPLICATE',firstName:'Existing',lastName:'Fixture',email:'reserved@example.test',joiningDate:new Date('2026-11-10')}});
  const duplicate=await api(endpoint,'PATCH',{...body,expectedUpdatedAt:created.data.updatedAt,employeeCode:'DUPLICATE',email:'reserved@example.test'},auth);
  assert.equal(duplicate.status,409,JSON.stringify(duplicate.data));
  const edited=await api(endpoint,'PATCH',{...body,expectedUpdatedAt:created.data.updatedAt,phone:'9000000456'},auth);
  assert.equal(edited.status,200,JSON.stringify(edited.data));
  assert.equal(edited.data.phone,'9000000456');
  assert.equal(edited.data.personal.workLocation,loc.name);
  assert.equal((await api(endpoint,'PATCH',{...body,expectedUpdatedAt:'2020-01-01T00:00:00.000Z'},auth)).status,409);
 }finally{
  await new Promise<void>(resolve=>io.close(()=>resolve()));
  await app.close();
  await fixture.close();
 }
});
