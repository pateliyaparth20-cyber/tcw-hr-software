import {expect,test} from '@playwright/test';

test('HR can set a branch backup on mobile and the leave view honors assigned-review permissions',async({page})=>{
 const company={id:'company',name:'Approval Fixture',code:'FIX',plan:'ENTERPRISE',status:'ACTIVE',timezone:'Asia/Kolkata',currency:'INR',profile:{}};
 const user={id:'hr',scope:'TENANT',role:'HR_ADMIN',name:'HR Reviewer',employeeId:'hr-employee',permissions:['company:VIEW','company:MANAGE','leave:VIEW','leave:APPROVE','leave:REJECT','leave:EDIT','attendance:VIEW','employees:VIEW']};
 const employee={id:'worker',employeeCode:'E01',firstName:'Fixture',lastName:'Worker'};
 const leave={id:'leave1',employeeId:employee.id,employee,leaveTypeId:'vacation',startDate:'2027-01-04',endDate:'2027-01-04',days:1,status:'PENDING',reason:'Synthetic leave',approvalRouting:{source:'BACKUP',status:'PENDING'},canApprove:false,canReject:false,canCancel:false};
 let rules:Record<string,unknown>[]=[];
 const writes:Record<string,unknown>[]=[];
 await page.addInitScript(()=>{localStorage.setItem('tcw_cookie_consent_v1','essential');sessionStorage.setItem('tcw_active_window_tenant','1')});
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/auth/me')return route.fulfill({json:{user,company,csrf:'fixture'}});
  if(path==='/api/company')return route.fulfill({json:company});
  if(path==='/api/branch-approval-rules'){
   if(route.request().method()==='PUT'){const data=route.request().postDataJSON();writes.push(data);rules=[{...data,id:'rule1',updatedAt:'2026-12-11T08:00:00.000Z'}];return route.fulfill({json:rules[0]});}
   return route.fulfill({json:{items:rules,branches:[{id:'branch1',name:'Surat Office'}],reviewers:[{id:'u1',name:'Backup Manager',resources:['leave','punch-corrections']},{id:'u2',name:'Punch-Only Reviewer',resources:['punch-corrections']}]}});
  }
  if(path==='/api/leave')return route.fulfill({json:{items:[leave],summary:{PENDING:1},total:1}});
  if(path==='/api/employees')return route.fulfill({json:{items:[employee]}});
  if(path==='/api/leave-types')return route.fulfill({json:{items:[{id:'vacation',name:'Vacation'}]}});
  return route.fulfill({json:{items:[]}});
 });
 await page.setViewportSize({width:390,height:844});
 await page.goto('/settings?proxy=1#approval-workflows');
 const rulesRegion=page.getByRole('region',{name:'Approval Rules By Branch'});
 await expect(rulesRegion).toBeVisible();
 await rulesRegion.getByRole('button',{name:'Add Approval Rule',exact:true}).click();
 const dialog=page.locator('dialog.branch-approval-dialog');
 await expect(dialog.getByRole('heading',{name:'Add Approval Rule',exact:true})).toBeVisible();
 await dialog.getByRole('combobox',{name:'Branch',exact:true}).selectOption('branch1');
 const backup=dialog.getByLabel('Backup Approver');
 await expect(backup.locator('option[value=u2]')).toHaveCount(0);
 await dialog.getByLabel('Request Type').selectOption('punch-corrections');
 await expect(backup.locator('option[value=u2]')).toHaveCount(1);
 await dialog.getByLabel('Request Type').selectOption('leave');
 await backup.selectOption('u1');
 await expect(dialog.getByLabel('Reminder After (Hours)')).toHaveValue('24');
 await dialog.getByRole('button',{name:'Save Approval Rule',exact:true}).click();
 await expect(rulesRegion.getByText('Surat Office',{exact:true})).toBeVisible();
 expect(writes).toEqual([{branchId:'branch1',resource:'leave',primaryUserId:null,backupUserId:'u1',reminderHours:24,expectedUpdatedAt:null}]);
 expect(await rulesRegion.evaluate(el=>el.getBoundingClientRect().right)).toBeLessThanOrEqual(390);
 await page.setViewportSize({width:1280,height:900});
 await page.goto('/leave?proxy=1');
 const openRequest=()=>page.getByRole('row',{name:'View time off request for Fixture Worker'}).click();
 await openRequest();
 const wait=page.getByText('Waiting For Backup Approval',{exact:true});
 await expect(wait).toBeVisible();
 await expect(page.getByRole('button',{name:'Approve',exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Reject',exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Cancel Request',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Open actions for Fixture Worker time off request'}).click();
 await expect(page.getByRole('menuitem',{name:'View Details',exact:true})).toBeVisible();
 await expect(page.getByRole('menuitem',{name:'Approve',exact:true})).toHaveCount(0);
 leave.canApprove=true;leave.canReject=true;
 await page.reload();
 await openRequest();
 await expect(wait).toBeVisible();
 await expect(page.getByRole('button',{name:'Approve',exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Reject',exact:true})).toBeVisible();
});
