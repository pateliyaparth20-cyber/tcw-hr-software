import {expect,test} from '@playwright/test';
import {defaultLeaveSettings} from '../../packages/workforce-rules';

const fixtureEmployee={id:'leave-employee',firstName:'Casey',lastName:'Patel',employeeCode:'L001',designation:'Designer'};
const type={id:'annual',name:'annual LEAVE',annualDays:12,paid:true};
const row={id:'leave-fixture',employeeId:fixtureEmployee.id,employee:fixtureEmployee,leaveTypeId:type.id,startDate:'2027-01-08',endDate:'2027-01-08',days:1,status:'PENDING',reason:'Family appointment',createdAt:'2027-01-05T10:00:00Z'};

test('Time Off uses full width when empty and supports mobile requests and reviews',async({page})=>{
 const user={id:'fixture-hr',scope:'TENANT',role:'HR_ADMIN',name:'Fixture HR',loginId:'LEAVEHR',permissions:['leave:VIEW','leave:CREATE','leave:APPROVE','leave:REJECT','leave:EDIT','leave:MANAGE','leave:EXPORT','employees:VIEW','reports:EXPORT']};
 const company={id:'fixture-company',name:'Fixture Workspace',code:'TEST',status:'ACTIVE',plan:'ENTERPRISE',timezone:'Asia/Kolkata'};
 let rows:any[]=[];
 const writes:any[]=[];
 let requestAttempts=0;
 await page.addInitScript(()=>{
  localStorage.setItem('tcw_cookie_consent_v1','essential');
  sessionStorage.setItem('tcw_active_window_tenant','1');
 });
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname,method=route.request().method();
  if(path==='/api/auth/me')return route.fulfill({json:{user,csrf:'fixture',company}});
  if(path==='/api/employees')return route.fulfill({json:{items:[fixtureEmployee],total:1}});
  if(path==='/api/leave-policies')return route.fulfill({json:{value:defaultLeaveSettings,expectedId:null}});
  if(path==='/api/leave-settings-directory')return route.fulfill({json:{employees:[fixtureEmployee],types:[type],departments:[]}});
  if(path==='/api/leave-types')return route.fulfill({json:{items:[type]}});
  if(path==='/api/leave/balances')return route.fulfill({json:{items:[{...type,remaining:11,approved:0,pending:1,annual:12}],paidTaken:0,unpaidTaken:0}});
  if(path==='/api/leave'&&method==='GET')return route.fulfill({json:{items:rows,total:rows.length}});
  if(path.endsWith('/review')&&method==='POST'){
   const body=route.request().postDataJSON();writes.push({path,body});rows=rows.map(r=>r.id===row.id?{...r,status:body.decision}:r);
   return route.fulfill({json:rows[0]});
  }
  if(path==='/api/leave'&&method==='POST'){
   const body=route.request().postDataJSON();writes.push({path,body});requestAttempts++;
   if(requestAttempts===1)return route.fulfill({status:500,json:{message:'Mock request failed. Try again.'}});
   const created={...row,...body,id:'created-fixture',createdAt:'2027-01-06T11:00:00Z'};rows=[created,...rows];
   return route.fulfill({json:created});
  }
  if(method!=='GET')throw Error('Unexpected write to '+path);
  return route.fulfill({json:{items:[]}});
 });
 await page.setViewportSize({width:1512,height:900});
 await page.goto('/leave?proxy=1');
 const view=page.locator('.leave-workspace');
 await expect(view.getByRole('heading',{name:'Time Off',exact:true})).toBeVisible();
 await expect(view.getByText('No time off requests yet',{exact:true})).toBeVisible();
 await expect(view.getByRole('heading',{name:'Time Off Details'})).toHaveCount(0);
 const empty=await view.evaluate(el=>{
  const rect=(selector:string)=>el.querySelector(selector)!.getBoundingClientRect();
  const css=getComputedStyle(el.querySelector('.timeoff-v3-head')!);
  return {fillsWorkspace:Math.abs(rect('.timeoff-v3-layout').width-rect('.timeoff-v3-list').width)<2,gradient:css.backgroundImage,emptyHeight:rect('.leave-empty').height};
 });
 expect(empty).toMatchObject({fillsWorkspace:true,gradient:'none'});
 expect(empty.emptyHeight).toBeLessThan(230);
 await expect(view.getByRole('button',{name:'Request Time Off',exact:true})).toHaveCount(1);
 await expect(view.getByRole('link',{name:'Export',exact:true})).toHaveAttribute('href','/api/reports/leave?format=xlsx');
 await view.screenshot({path:'/tmp/leave-desktop.png',animations:'disabled'});

 rows=[row];
 await page.reload();
 await expect(view.getByRole('heading',{name:'Time Off Details'})).toBeVisible();
 await expect(view.getByText('11 days remaining',{exact:true})).toBeVisible();
 const list=view.getByRole('region',{name:'Requests',exact:true});
 await view.getByLabel('Filter leave year').selectOption('2027');
 await expect(list.getByRole('row',{name:/Casey Patel/})).toHaveCount(1);
 await view.getByLabel('Search time off requests').fill('no such employee');
 await expect(view.getByText('No matching time off requests',{exact:true})).toBeVisible();
 await expect(view.getByRole('heading',{name:'Time Off Details'})).toHaveCount(0);
 await view.getByRole('button',{name:'Reset filters',exact:true}).click();
 const filter=view.getByRole('group',{name:'Filter Requests By Status'});
 const all=filter.getByRole('button',{name:'All Requests (1)',exact:true});
 const pendingFilter=filter.getByRole('button',{name:'Pending (1)',exact:true});
 await all.focus();
 await page.keyboard.press('Tab');
 await expect(pendingFilter).toBeFocused();
 await page.keyboard.press('Space');
 await expect(pendingFilter).toHaveAttribute('aria-pressed','true');

 for(const width of [390,320]){
  await page.setViewportSize({width,height:844});
  await expect(list.getByRole('row',{name:/Casey Patel/})).toBeVisible();
  const sizes=await view.evaluate(el=>{
   const table=el.querySelector('.timeoff-v3-table')!,wrap=table.parentElement!,r=el.querySelector('.timeoff-v3-table tbody tr')!;
   return {grid:getComputedStyle(r).display,tableFits:wrap.scrollWidth<=wrap.clientWidth+1,bodyFits:document.documentElement.scrollWidth<=innerWidth+1};
  });
  expect(sizes).toEqual({grid:'grid',tableFits:true,bodyFits:true});
 }
 await expect(list.locator('.leave-card-label').first()).toHaveText('Leave Type');
 await expect(list.locator('.leave-cell-type [data-ui-verbatim]')).toHaveJSProperty('innerText','annual LEAVE');
 await view.screenshot({path:'/tmp/leave-mobile.png',animations:'disabled'});
 await list.getByRole('row',{name:/Casey Patel/}).click();
 const details=view.getByRole('complementary',{name:'Time Off Details'});
 await expect(details).toBeFocused();
 await details.getByRole('button',{name:'Approve',exact:true}).click();
 await page.getByRole('dialog',{name:'Approve request'}).getByRole('button',{name:'Approve Request',exact:true}).click();
 await expect(filter.getByRole('button',{name:'Approved (1)',exact:true})).toBeVisible();
 expect(writes[0]).toMatchObject({path:'/api/leave/leave-fixture/review',body:{decision:'APPROVED'}});

 await view.getByRole('button',{name:'Request Time Off',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Request Time Off'});
 await expect(dialog.locator('.record-form-section')).toHaveCount(3);
 await dialog.locator('#field-employeeId').selectOption(fixtureEmployee.id);
 await dialog.locator('#field-leaveTypeId').selectOption(type.id);
 await dialog.locator('#field-startDate').fill('2027-01-09');
 await dialog.locator('#field-endDate').fill('2027-01-09');
 await dialog.locator('#field-reason').fill('Test leave request');
 await dialog.getByRole('button',{name:'Submit Request',exact:true}).click();
 await expect(dialog.getByRole('alert')).toContainText('Mock request failed.');
 await expect(dialog.locator('#field-reason')).toHaveValue('Test leave request');
 await dialog.getByRole('button',{name:'Submit Request',exact:true}).click();
 await expect(dialog).toHaveCount(0);
 expect(writes[1].body.requestKey).toBeTruthy();
 expect(writes[2].body.requestKey).toBe(writes[1].body.requestKey);
 const nav=view.getByRole('navigation',{name:'Time Off Sections'});
 await nav.getByRole('button',{name:'Leave Policies',exact:true}).click();
 await expect(nav.getByRole('button',{name:'Leave Policies',exact:true})).toHaveAttribute('aria-current','page');
 await expect(view.getByRole('heading',{name:'Leave Policies',exact:true})).toBeVisible();
 await expect(view.getByLabel('Effective Month')).toBeVisible();
 await nav.getByRole('button',{name:'Leave Types',exact:true}).click();
 await expect(nav.getByRole('button',{name:'Leave Types',exact:true})).toHaveAttribute('aria-current','page');
 await expect(view.getByText('annual LEAVE',{exact:true})).toBeVisible();
 await nav.getByRole('button',{name:'Requests',exact:true}).click();
 await expect(view.getByRole('region',{name:'Requests',exact:true})).toBeVisible();
 expect(writes).toHaveLength(3);
});
