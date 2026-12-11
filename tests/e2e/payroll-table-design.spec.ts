import {expect,test} from '@playwright/test';
import {defaultPayrollSettings} from '../../packages/workforce-rules';

test('Pay Items and Employee Salaries use soft table surfaces, row separators and icon-only hover',async({page})=>{
 const month=new Date().toISOString().slice(0,7);
 const employee={id:'emp-fixture',employeeCode:'E-101',firstName:'aarti',lastName:'van Shah',status:'ACTIVE',monthlySalary:4500000};
 const payItem={id:'record-fixture',employeeId:employee.id,name:'Q4 bonus',kind:'EARNING',month,amount:315000,status:'PENDING',updatedAt:'2026-01-01T00:00:00.000Z'};
 const user={id:'hr-fixture',scope:'TENANT',role:'HR_ADMIN',name:'Payroll Tester',loginId:'FIX01',permissions:['payroll:VIEW','payroll:CREATE','payroll:MANAGE','payroll:APPROVE','company:EDIT']};
 const company={id:'pay-fixture',name:'Payroll Fixture',code:'FIX',status:'ACTIVE',plan:'ENTERPRISE',timezone:'Asia/Kolkata',currency:'INR'};
 const writes:string[]=[];
 await page.addInitScript(()=>{localStorage.setItem('tcw_cookie_consent_v1','essential');sessionStorage.setItem('tcw_active_window_tenant','1')});
 await page.route('**/api/**',async route=>{
  const {pathname}=new URL(route.request().url());
  if(route.request().method()!=='GET')writes.push(pathname);
  if(pathname==='/api/auth/me')return route.fulfill({json:{user,csrf:'fixture',company}});
  if(pathname==='/api/payroll-settings')return route.fulfill({json:{id:'settings',expectedId:'settings',value:defaultPayrollSettings}});
  if(pathname==='/api/payroll-settings-directory')return route.fulfill({json:{employees:[employee]}});
  if(pathname==='/api/payroll-payment-settings')return route.fulfill({json:{connection:null,timezone:company.timezone,bankConnectors:[],secureStorageReady:true}});
  if(pathname==='/api/pay-items')return route.fulfill({json:{items:[payItem]}});
  if(pathname==='/api/salary-contracts')return route.fulfill({json:{items:[{id:'contract-fixture',employeeId:employee.id,kind:'MONTHLY',effectiveMonth:month,amount:4500000,data:{}}]}});
  return route.fulfill({json:{items:[]}});
 });
 await page.goto('/payroll?tab=items&proxy=1');
 const table=page.getByRole('table',{name:'Pay Items'});
 await expect(table.getByRole('columnheader')).toHaveText(['Employee','Name','Kind','Month','Amount','Status','Actions']);
 await expect(table.locator('td strong').first()).toHaveJSProperty('innerText','aarti van Shah');
 await expect(table.getByText('Q4 bonus',{exact:true})).toBeVisible();
 await expect(table.getByText('Earning',{exact:true})).toBeVisible();
 const picker=page.getByLabel('Pay Item Month');
 await expect(picker).toHaveValue(month);
 expect(await picker.evaluate(el=>({width:el.getBoundingClientRect().width,radius:getComputedStyle(el).borderRadius}))).toEqual({width:208,radius:'10px'});
 expect(await page.locator('.payroll-pay-item-results').evaluate(el=>getComputedStyle(el).borderRadius)).toBe('14px');
 expect(await table.getByRole('columnheader').first().evaluate(el=>({column:getComputedStyle(el).borderInlineEndWidth,row:getComputedStyle(el).borderBlockEndWidth}))).toEqual({column:'0px',row:'1px'});
 const edit=table.getByRole('button',{name:'Edit pay item'});
 const style=()=>edit.evaluate(el=>({color:getComputedStyle(el).color,background:getComputedStyle(el).backgroundColor,shadow:getComputedStyle(el).boxShadow}));
 const initial=await style();
 await edit.hover();
 await expect.poll(style).toMatchObject({color:'rgb(109, 40, 217)',background:'rgba(0, 0, 0, 0)',shadow:'none'});
 expect(initial.color).not.toBe((await style()).color);
 await page.getByRole('button',{name:'Add Pay Item'}).focus();
 for(let step=0;step<3;step++){
  await page.keyboard.press('Tab');
  if(await edit.evaluate(el=>el===document.activeElement))break;
 }
 await expect(edit).toBeFocused();
 expect(await edit.evaluate(el=>getComputedStyle(el).outlineStyle)).toBe('solid');
 await page.keyboard.press('Enter');
 await expect(page.getByRole('dialog',{name:'Pay item',exact:true})).toBeVisible();
 await expect(page.getByLabel('Component / description')).toHaveValue(payItem.name);
 await page.getByRole('button',{name:'Cancel',exact:true}).click();
 await table.getByRole('button',{name:'Delete pay item'}).click();
 await expect(page.getByRole('dialog',{name:'Delete pay item?',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Cancel',exact:true}).click();
 for(const width of [390,320]){
  await page.setViewportSize({width,height:850});
  await expect(table).toBeVisible();
  expect(await table.locator('..').evaluate((el,w)=>el.scrollWidth>el.clientWidth&&el.getBoundingClientRect().right<=w,width)).toBe(true);
 }
 await picker.fill('2024-05');
 await expect(page.getByRole('status').filter({hasText:'No Pay Items For May 2024.'})).toBeVisible();
 await expect(table.getByRole('columnheader')).toHaveCount(7);
 await page.getByRole('navigation',{name:'Payroll sections'}).getByRole('button',{name:'Employee Salaries',exact:true}).click();
 await expect(page.locator('.payroll-person-label strong')).toHaveJSProperty('innerText','aarti van Shah');
 await expect(page.getByRole('button',{name:'Edit salary contract'})).toBeVisible();
 await page.setViewportSize({width:1280,height:850});
 await page.getByRole('navigation',{name:'Payroll sections'}).getByRole('button',{name:'Payment Settings',exact:true}).click();
 await page.getByRole('group',{name:'Direct salary payouts'}).getByRole('button',{name:/RazorpayX/}).click();
 const eye=page.getByRole('button',{name:'Show password',exact:true});
 await eye.hover();
 await expect.poll(()=>eye.evaluate(el=>({color:getComputedStyle(el).color,bg:getComputedStyle(el).backgroundColor}))).toEqual({color:'rgb(109, 40, 217)',bg:'rgba(0, 0, 0, 0)'});
 expect(writes).toEqual([]);
});

test('password eye hover and toggling never paint its background',async({page})=>{
 await page.goto('/login');
 const eye=page.getByRole('button',{name:'Show password',exact:true});
 await expect(eye).toBeVisible();
 await eye.hover();
 const iconStyle=()=>page.locator('.entry-password-control button').evaluate(el=>({eye:getComputedStyle(el).color,background:getComputedStyle(el).backgroundColor,shadow:getComputedStyle(el).boxShadow}));
 await expect.poll(iconStyle).toEqual({eye:'rgb(109, 40, 217)',background:'rgba(0, 0, 0, 0)',shadow:'none'});
 await eye.click();
 await expect(page.getByRole('button',{name:'Hide password',exact:true})).toBeVisible();
 await expect(page.locator('.entry-password-control input')).toHaveAttribute('type','text');
 await expect.poll(iconStyle).toMatchObject({background:'rgba(0, 0, 0, 0)'});
});
