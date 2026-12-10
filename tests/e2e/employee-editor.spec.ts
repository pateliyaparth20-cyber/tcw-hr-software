import {expect,test} from '@playwright/test';

test('employee editor creates and edits records using central selections',async({page})=>{
 if(process.env.EMPLOYEE_EDITOR_MOBILE)await page.setViewportSize({width:390,height:844});
 await page.addInitScript(()=>{
  localStorage.setItem('tcw_cookie_consent_v1','essential');
  sessionStorage.setItem('tcw_active_window_tenant','1');
 });
 const id='472b31f3-85d9-4831-86a4-32ef20632c12',version='2026-12-10T10:20:00.000Z';
 let employee:Record<string,any>|undefined,post:Record<string,any>|undefined,patch:Record<string,any>|undefined;
 const response={departments:[{id:'dep',name:'Engineering'}],teams:[{id:'team',name:'Platform team'}],branches:[{id:'branch',name:'Ahmedabad'}],designations:[{id:'designation',name:'Engineer'}],shifts:[{id:'shift',name:'General'}],locations:[{id:'location',name:'Hybrid'}],managers:[{id,name:'Self option'},{id:'manager',name:'Sam Lead · M01'}]};
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),method=route.request().method();
  if(url.pathname==='/api/auth/me')return route.fulfill({json:{user:{id:'fixture',name:'Fixture HR',scope:'TENANT',role:'HR',permissions:['employees:VIEW','employees:CREATE','employees:EDIT','organization:VIEW']},company:{id:'fixture-company',name:'Fixture HR',code:'FIXTURE',plan:'ENTERPRISE',status:'ACTIVE'},csrf:'sample'}});
  if(url.pathname==='/api/employees/form-options')return route.fulfill({json:response});
  if(url.pathname==='/api/employees'&&method==='POST'){
   post=route.request().postDataJSON();
   employee={...post,id,updatedAt:version,departmentName:'Engineering',shiftName:'General'};
   return route.fulfill({json:employee});
  }
  if(url.pathname==='/api/employees/'+id&&method==='PATCH'){
   patch=route.request().postDataJSON();employee={...employee,...patch};
   return route.fulfill({json:employee});
  }
  if(url.pathname==='/api/employees/'+id)return route.fulfill({json:employee});
  return route.fulfill({json:{items:url.pathname==='/api/employees'&&employee?[employee]:[],total:employee?1:0}});
 });
 await page.goto('/employees?proxy=1');
 await page.getByRole('button',{name:'Add Employee',exact:true}).first().click();
 const add=page.getByRole('dialog',{name:'Add employee'});
 const field=(dialog:typeof add,key:string)=>dialog.locator(`[id="field-${key}"]`);
 await expect(add.getByRole('navigation',{name:'Employee form sections'})).toBeVisible();
 await expect(add.getByText('Assignment choices come from your company’s central settings.')).toBeVisible();
 await expect(field(add,'monthlySalary')).toHaveCount(0);
 await field(add,'employeeCode').fill('ENG-01');
 await field(add,'firstName').fill('Riya');
 await field(add,'lastName').fill('Fixture');
 await field(add,'email').fill('employee@example.test');
 await field(add,'phone').fill('9000000123');
 await field(add,'departmentId').selectOption({label:'Engineering'});
 await field(add,'teamId').selectOption({label:'Platform team'});
 await field(add,'branchId').selectOption({label:'Ahmedabad'});
 await field(add,'designation').selectOption({label:'Engineer'});
 await field(add,'shiftId').selectOption({label:'General'});
 await field(add,'managerId').selectOption({label:'Sam Lead · M01'});
 await field(add,'personal.workLocation').selectOption({label:'Hybrid'});
 await field(add,'joiningDate').fill('2026-12-10');
 await add.getByRole('button',{name:'Create employee',exact:true}).click();
 await expect(add).toHaveCount(0);
 expect(post).toMatchObject({employeeCode:'ENG-01',departmentId:'dep',teamId:'team',branchId:'branch',designation:'Engineer',shiftId:'shift',managerId:'manager',personal:{workLocation:'Hybrid'}});
 expect(post).not.toHaveProperty('monthlySalary');
 await page.getByRole('button',{name:'Edit employee',exact:true}).click();
 const edit=page.getByRole('dialog',{name:'Edit employee'});
 await expect(field(edit,'designation')).toHaveValue('Engineer');
 await expect(field(edit,'managerId').locator('option[value="'+id+'"]')).toHaveCount(0);
 await field(edit,'phone').fill('9000000456');
 await edit.getByRole('button',{name:'Save changes',exact:true}).click();
 await expect(edit).toHaveCount(0);
 expect(patch).toMatchObject({expectedUpdatedAt:version,phone:'9000000456',departmentId:'dep'});
});
