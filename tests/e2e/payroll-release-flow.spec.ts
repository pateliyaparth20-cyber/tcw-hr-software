import {expect,test} from '@playwright/test';

test('HR separates payment settings and checks the exact batch before releasing payroll',async({page})=>{
 const user={id:'hr-fixture',scope:'TENANT',role:'HR_ADMIN',name:'Payroll Tester',loginId:'FIX01',permissions:['payroll:VIEW','payroll:CREATE','payroll:MANAGE','payroll:APPROVE','payroll:EXPORT','company:EDIT']};
 const company={id:'pay-fixture',name:'Payroll Fixture',code:'FIX',status:'ACTIVE',plan:'ENTERPRISE',timezone:'Asia/Kolkata',currency:'INR'};
 const month=new Intl.DateTimeFormat('en-CA',{timeZone:company.timezone,year:'numeric',month:'2-digit'}).format(new Date());
 const [y,m]=month.split('-').map(Number);
 const prior=new Date(Date.UTC(y,m-2,1)).toISOString().slice(0,7);
 const employee={id:'item',employeeId:'employee-fixture',employeeCode:'E101',employeeName:'Synthetic Employee',gross:4200000,net:4000000,deductions:200000,components:[],scheduledDays:25,payableUnits:2500};
 let finalized=false;
 const posts:{path:string;body:any}[]=[];
 await page.addInitScript(()=>{
  localStorage.setItem('tcw_cookie_consent_v1','essential');
  sessionStorage.setItem('tcw_active_window_tenant','1');
 });
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),path=url.pathname,method=route.request().method();
  if(path==='/api/auth/me')return route.fulfill({json:{user,csrf:'fixture',company}});
  if(path==='/api/payroll')return route.fulfill({json:{items:[{id:'run-fixture',month:prior,status:finalized?'LOCKED':'REVIEW',items:[employee],totalGross:employee.gross,totalNet:employee.net}]}});
  if(path.endsWith('/payslip-email-readiness'))return route.fulfill({json:{runId:'run-fixture',month:prior,locked:finalized,deliveryEnabled:false,total:1,ready:1,missingVerifiedEmail:0,noActiveEmployeeAccount:0,ambiguousEmployeeAccounts:0}});
  if(path.endsWith('/finalize')&&method==='POST'){
   posts.push({path,body:route.request().postDataJSON()});finalized=true;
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
 await expect(nav.getByRole('button',{name:'Payroll Settings',exact:true})).toBeVisible();
 await nav.getByRole('button',{name:'Payment Settings',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Company payment settings'})).toBeVisible();
 await nav.getByRole('button',{name:'Reconciliation',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Payment reconciliation'})).toBeVisible();
 await nav.getByRole('button',{name:'Payroll',exact:true}).click();
 await page.getByRole('button',{name:'Finalize payroll',exact:true}).click();
 const finalize=page.getByRole('dialog',{name:'Finalize payroll?'});
 await expect(finalize.getByText('1 verified emails',{exact:true})).toBeVisible();
 await expect(finalize.getByText('Email delivery is not enabled.',{exact:false})).toBeVisible();
 await finalize.getByRole('button',{name:'Confirm',exact:true}).click();
 await expect(finalize).toHaveCount(0);
 await expect(page.getByRole('heading',{name:/Statutory review/i})).toBeVisible();
 expect(posts).toEqual([{path:'/api/payroll/run-fixture/finalize',body:{}}]);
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
 expect(posts[1]).toEqual({path:'/api/payroll/run-fixture/payout',body:{confirm:true,mode:'IMPS',expectedFingerprint:'a'.repeat(64)}});
});
