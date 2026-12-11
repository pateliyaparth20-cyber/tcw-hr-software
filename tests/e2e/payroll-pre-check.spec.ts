import {expect,test} from '@playwright/test';

test('Payroll Runs shows a month-scoped read-only Pre-Check on desktop and mobile',async({page})=>{
 const timezone='Asia/Kolkata',company={id:'fixture',name:'Fixture HR',code:'FIX',plan:'ENTERPRISE',status:'ACTIVE',timezone,currency:'INR'};
 const user={id:'fixture',scope:'TENANT',role:'HR_ADMIN',name:'Payroll Tester',permissions:['payroll:VIEW','payroll:CREATE','payroll:APPROVE','attendance:VIEW','employees:VIEW','employees:EDIT']};
 const now=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit'}).format(new Date());
 const [y,m]=now.split('-').map(Number);
 const month=new Date(Date.UTC(y,m-2,1)).toISOString().slice(0,7),prior=new Date(Date.UTC(y,m-3,1)).toISOString().slice(0,7);
 const item={id:'item',employeeId:'employee',employeeCode:'E-101',employeeName:'fixture Employee',net:3880000,gross:4070000,deductions:190000,payableUnits:2300,components:[]};
 const delta={net:-320000,gross:-300000,deductions:20000,overtimePay:15000,overtimeMinutes:30,unpaidLeaveUnits:200,absentDays:0,payableUnits:-200};
 const calls:string[]=[];
 let fail=false;
 await page.addInitScript(()=>{localStorage.setItem('tcw_cookie_consent_v1','essential');sessionStorage.setItem('tcw_active_window_tenant','1')});
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),path=url.pathname;
  if(route.request().method()!=='GET')calls.push(path);
  if(path==='/api/auth/me')return route.fulfill({json:{user,company,csrf:'fixture'}});
  if(path==='/api/payroll')return route.fulfill({json:{items:[{id:'run',month,status:'REVIEW',items:[item],totalGross:item.gross,totalNet:item.net}]}});
  if(path==='/api/payroll/pre-check'){
   const selected=url.searchParams.get('month');
   if(fail)return route.fulfill({status:503,json:{message:'Unavailable'}});
   const prepared=selected===month;
   return route.fulfill({json:{month:selected,runId:prepared?'run':null,previousMonth:prior,hasBaseline:prepared,prepared,pendingCorrections:prepared?2:0,bankCheckApplies:true,bankIssues:prepared?1:0,netChanges:prepared?1:0,employeeCount:prepared?1:0,items:prepared?[{...item,previousNet:4200000,delta,bankIssue:true,manual:false}]:[]}});
  }
  return route.fulfill({json:{items:[],pendingCount:0}});
 });
 await page.goto('/payroll?proxy=1');
 const section=page.getByRole('region',{name:'Payroll Pre-Check'});
 await expect(section.getByText('fixture Employee',{exact:true})).toBeVisible();
 await expect(section.getByText('−₹3,200.00 Net',{exact:true})).toBeVisible();
 await expect(section.getByText('Unpaid Leave +2 d',{exact:true})).toBeVisible();
 await expect(section.getByText('Overtime Pay +₹150.00',{exact:true})).toBeVisible();
 await expect(section.getByRole('link',{name:'Review Corrections'})).toHaveAttribute('href','/attendance?tab=corrections&month='+month);
 await expect(section.getByRole('link',{name:'Review Bank Details'})).toHaveAttribute('href','/employees?search=E-101');
 await page.setViewportSize({width:390,height:844});
 await expect(section).toBeVisible();
 expect(await section.evaluate(el=>el.getBoundingClientRect().right)).toBeLessThanOrEqual(390);
 await page.locator('input[type=month]').fill(prior);
 await expect(section.getByText('Prepare payroll to check salaries and bank details.')).toBeVisible();
 await expect(section.getByText('fixture Employee',{exact:true})).toHaveCount(0);
 await page.locator('input[type=month]').fill(month);
 await expect(section.getByText('fixture Employee',{exact:true})).toBeVisible();
 fail=true;
 let failedRequest=page.waitForResponse(r=>r.url().includes('/payroll/pre-check')&&r.status()===503);
 await section.getByRole('button',{name:'Refresh',exact:true}).click();
 await failedRequest;
 await expect(section.getByText('Pre-Check Unavailable. Refresh To Try Again.')).toBeVisible();
 expect(calls).toEqual([]);
});
