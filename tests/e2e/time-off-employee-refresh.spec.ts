import {expect,test} from '@playwright/test';

test('mobile self-service keeps employee requests and decision permissions intact',async({page})=>{
 const person={id:'employee',firstName:'casey',lastName:'Patel',employeeCode:'EMP-1'};
 const user={id:'user',scope:'TENANT',role:'EMPLOYEE',employeeId:person.id,name:'casey Patel',permissions:['leave:VIEW','leave:CREATE']};
 const company={id:'co',name:'Fixture',code:'FIX',status:'ACTIVE',plan:'ENTERPRISE',timezone:'Asia/Kolkata'};
 let rows=[{id:'r',employeeId:person.id,employee:person,leaveTypeId:'annual',startDate:'2027-01-06',endDate:'2027-01-06',days:1,status:'PENDING',reason:'Personal',approvalRouting:{source:'BACKUP',status:'PENDING'},canApprove:false,canReject:false}];
 await page.addInitScript(()=>{localStorage.setItem('tcw_cookie_consent_v1','essential');sessionStorage.setItem('tcw_active_window_tenant','1')});
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/auth/me')return route.fulfill({json:{user,company,csrf:'fixture'}});
  if(path==='/api/leave')return route.fulfill({json:{items:rows,total:rows.length}});
  if(path==='/api/leave-types')return route.fulfill({json:{items:[{id:'annual',name:'annual LEAVE'}]}});
  return route.fulfill({json:{items:[]}});
 });
 await page.setViewportSize({width:320,height:800});
 await page.goto('/leave?proxy=1');
 await expect(page.getByRole('navigation',{name:'Time Off Sections'})).toHaveCount(0);
 const row=page.getByRole('row',{name:/View time off request for casey Patel/i});
 await expect(row).toBeVisible();
 await expect(page.getByRole('complementary',{name:'Time Off Details'})).toHaveCount(0);
 await row.click();
 const detail=page.getByRole('complementary',{name:'Time Off Details'});
 await expect(detail).toBeFocused();
 await expect(detail.getByText('Waiting For Backup Approval')).toBeVisible();
 await expect(detail.getByRole('button',{name:'Approve',exact:true})).toHaveCount(0);
 await detail.getByRole('button',{name:'Close time off details'}).click();
 await expect(row).toBeFocused();
 await page.getByRole('button',{name:'Request Time Off',exact:true}).click();
 await expect(page.locator('dialog.leave-request-dialog')).toBeVisible();
 await expect(page.locator('#field-employeeId')).toHaveCount(0);
 await expect(page.locator('#field-leaveTypeId')).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});
