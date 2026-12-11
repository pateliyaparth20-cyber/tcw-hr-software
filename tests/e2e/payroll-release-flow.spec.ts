import {expect,test} from '@playwright/test';

test('HR separates payment settings and checks the exact batch before releasing payroll',async({page})=>{
 const user={id:'hr-fixture',scope:'TENANT',role:'HR_ADMIN',name:'Payroll Tester',loginId:'FIX01',permissions:['payroll:VIEW','payroll:CREATE','payroll:MANAGE','payroll:APPROVE','payroll:EXPORT','company:EDIT']};
 const company={id:'pay-fixture',name:'Payroll Fixture',code:'FIX',status:'ACTIVE',plan:'ENTERPRISE',timezone:'Asia/Kolkata',currency:'INR'};
 const month=new Intl.DateTimeFormat('en-CA',{timeZone:company.timezone,year:'numeric',month:'2-digit'}).format(new Date());
 const [y,m]=month.split('-').map(Number);
 const prior=new Date(Date.UTC(y,m-2,1)).toISOString().slice(0,7);
 const employee={id:'item',employeeId:'employee-fixture',employeeCode:'E101',employeeName:'Synthetic Employee',gross:4200000,net:4000000,deductions:200000,components:[],scheduledDays:25,payableUnits:2500};
 let phase='NOT_PREPARED';
 const posts:{path:string;body:any}[]=[];
 await page.addInitScript(()=>{
  localStorage.setItem('tcw_cookie_consent_v1','essential');
  sessionStorage.setItem('tcw_active_window_tenant','1');
 });
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),path=url.pathname,method=route.request().method();
  if(path==='/api/auth/me')return route.fulfill({json:{user,csrf:'fixture',company}});
  if(path==='/api/payroll'){
   if(method==='POST'){posts.push({path,body:route.request().postDataJSON()});phase='REVIEW';return route.fulfill({json:{id:'run-fixture'}});}
   return route.fulfill({json:{items:phase==='NOT_PREPARED'?[]:[{id:'run-fixture',month:prior,status:phase,items:[employee],totalGross:employee.gross,totalNet:employee.net}]}});
  }
  if(path.endsWith('/payment-challan'))return route.fulfill({json:{number:'SAL-FIXTURE',month:prior,company,note:'Internal salary payment record',generatedAt:new Date().toISOString(),items:[employee],totals:{employees:1,gross:employee.gross,net:employee.net,deductions:employee.deductions,paid:0,paidEmployees:0,pending:employee.net,pendingEmployees:1,failed:0,failedEmployees:0}}});
  if(path.endsWith('/payslip-email-readiness'))return route.fulfill({json:{runId:'run-fixture',month:prior,locked:phase==='LOCKED',deliveryEnabled:false,total:1,ready:1,missingVerifiedEmail:0,noActiveEmployeeAccount:0,ambiguousEmployeeAccounts:0}});
  if(path.endsWith('/finalize')&&method==='POST'){
   posts.push({path,body:route.request().postDataJSON()});phase='LOCKED';
   return route.fulfill({json:{status:'LOCKED'}});
  }
  if(path.endsWith('/payment-overview')){
   const mode=url.searchParams.get('mode')??'NEFT';
   return route.fulfill({json:{mode,directFingerprint:(mode==='IMPS'?'a':'b').repeat(64),ready:true,remainingCount:1,remainingNet:employee.net,totalNet:employee.net,issues:[],timezone:company.timezone,schedules:[],items:[{...employee,accountHint:'••••1234',ifsc:'ABCD0123456',issues:[],paymentStatus:'NOT_STARTED'}]}});
  }
  if(path.endsWith('/payouts'))return route.fulfill({json:{items:[],config:{enabled:true,mode:'NEFT'}}});
  if(path.endsWith('/payout')&&method==='POST'){
   posts.push({path,body:route.request().postDataJSON()});
   return route.fulfill({status:409,json:{message:'Payroll or bank details changed. Review the current payout preview before paying.'}});
  }
  if(path==='/api/payroll-payment-settings')return route.fulfill({json:{connection:{provider:'BANK_FILE',revision:1,accountLabel:'Fixture salary account',mode:'NEFT',enabled:false},timezone:company.timezone,bankConnectors:[]}});
  return route.fulfill({json:{items:[]}});
 });
 await page.goto('/payroll?proxy=1');
 const nav=page.getByRole('navigation',{name:'Payroll sections'});
 await expect(nav.getByRole('button',{name:'Payroll Settings',exact:true})).toHaveCount(0);
 await expect(nav.getByRole('button',{name:'Salary Structure',exact:true})).toBeVisible();
 await nav.getByRole('button',{name:'Payment Settings',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Company payment settings'})).toBeVisible();
 await nav.getByRole('button',{name:'Reconciliation',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Payment reconciliation'})).toBeVisible();
 await nav.getByRole('button',{name:'Payroll runs',exact:true}).click();
 await expect(page.getByText('No payroll run for this month')).toBeVisible();
 await page.getByRole('button',{name:'Prepare payroll',exact:true}).click();
 await page.getByRole('button',{name:'Finalize payroll',exact:true}).click();
 const finalize=page.getByRole('dialog',{name:'Finalize payroll?'});
 await expect(finalize.getByText('1 verified emails',{exact:true})).toBeVisible();
 await expect(finalize.getByText('Email delivery is not enabled.',{exact:false})).toBeVisible();
 await finalize.getByRole('button',{name:'Confirm',exact:true}).click();
 await expect(finalize).toHaveCount(0);
 await expect(page.getByRole('heading',{name:/Statutory review/i})).toBeVisible();
 expect(posts).toEqual([{path:'/api/payroll',body:{month:prior}},{path:'/api/payroll/run-fixture/finalize',body:{}}]);
 await page.getByRole('button',{name:'Salary Payment Challan',exact:true}).click();
 const challan=page.getByRole('dialog',{name:'Salary Payment Challan',exact:true});
 await expect(challan.getByText('SAL-FIXTURE',{exact:true})).toBeVisible();
 await challan.getByRole('button',{name:'Close dialog',exact:true}).click();
 await page.getByRole('button',{name:'Review bank payouts',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:/Review salary release/});
 await expect(dialog.getByText('••••1234',{exact:true})).toBeVisible();
 const approve=dialog.getByRole('button',{name:'Approve & submit bank payout',exact:true});
 const checkbox=dialog.getByRole('checkbox');
 await expect(approve).toBeDisabled();
 await checkbox.check();await expect(approve).toBeEnabled();
 await dialog.getByLabel('Transfer mode',{exact:true}).selectOption('IMPS');
 await expect(checkbox).not.toBeChecked();
 await expect(approve).toBeDisabled();
 await checkbox.check();await approve.click();
 await expect(dialog.getByRole('alert')).toContainText('Payroll or bank details changed');
 await expect(approve).toBeDisabled();
 expect(posts[2]).toEqual({path:'/api/payroll/run-fixture/payout',body:{confirm:true,mode:'IMPS',expectedFingerprint:'a'.repeat(64)}});
});
