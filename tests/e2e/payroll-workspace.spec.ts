import {expect,test} from '@playwright/test';
import {defaultPayrollSettings} from '../../packages/workforce-rules';

test('payroll exposes all seven setup views directly and preserves existing settings on mobile',async({page})=>{
 const user={id:'hr-fixture',scope:'TENANT',role:'HR_ADMIN',name:'Payroll Tester',loginId:'FIX01',permissions:['payroll:VIEW','payroll:CREATE','payroll:MANAGE','payroll:APPROVE','company:EDIT']};
 const company={id:'pay-fixture',name:'Payroll Fixture',code:'FIX',status:'ACTIVE',plan:'ENTERPRISE',timezone:'Asia/Kolkata',currency:'INR'};
 const settings=structuredClone(defaultPayrollSettings);
 settings.company.legalName='Fixture Company';
 let revision=1;
 const writes:any[]=[];
 await page.addInitScript(()=>{
  localStorage.setItem('tcw_cookie_consent_v1','essential');
  sessionStorage.setItem('tcw_active_window_tenant','1');
 });
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),method=route.request().method();
  if(url.pathname==='/api/auth/me')return route.fulfill({json:{user,csrf:'fixture',company}});
  if(url.pathname==='/api/payroll-settings'){
   if(method==='POST'){
    const body=route.request().postDataJSON();writes.push(body);
    settings.company.legalName=body.value.company.legalName;revision++;
   }
   return route.fulfill({json:{id:'settings-'+revision,expectedId:'settings-'+revision,value:settings}});
  }
  if(url.pathname==='/api/payroll-payment-settings')return route.fulfill({json:{connection:null,timezone:company.timezone,bankConnectors:[],secureStorageReady:true}});
  if(method!=='GET')throw new Error('Unexpected '+method+' '+url.pathname);
  return route.fulfill({json:{items:[],employees:[]}});
 });
 await page.setViewportSize({width:390,height:844});
 await page.goto('/payroll?tab=payments&payrollSection=settings&payrollTab=statutory&proxy=1');
 const nav=page.getByRole('navigation',{name:'Payroll sections'});
 await expect(nav.getByRole('button',{name:'Payroll Settings',exact:true})).toHaveCount(0);
 await expect(page.getByRole('heading',{name:'Deductions & Statutory',exact:true})).toBeVisible();
 await page.reload();await expect(page.getByRole('heading',{name:'Deductions',exact:true})).toBeVisible();
 await expect(nav.getByRole('group')).toHaveCount(0);
 await expect(nav.getByRole('button')).toHaveCount(10);
 await expect(nav.locator('button svg[aria-hidden="true"]')).toHaveCount(10);
 const activeStyle=async()=>nav.locator('button[aria-current="page"]').evaluate(el=>{
  const style=getComputedStyle(el),svg=getComputedStyle(el.querySelector('svg')!),label=getComputedStyle(el.querySelector('span')!);
  return {foreground:style.color,icon:svg.stroke,text:label.color,backgroundColor:style.backgroundColor,shadow:style.boxShadow,border:style.borderTopWidth};
 });
 const purple='rgb(101, 41, 185)';
 const textAndIconOnly={foreground:purple,icon:purple,text:purple,backgroundColor:'rgba(0, 0, 0, 0)',shadow:'none',border:'0px'};
 expect(await activeStyle()).toEqual(textAndIconOnly);
 const measure=async()=>nav.evaluate(el=>{
  const buttons=Array.from(el.querySelectorAll('button')),first=buttons[0].getBoundingClientRect(),last=buttons.at(-1)!.getBoundingClientRect(),bar=el.getBoundingClientRect();
  return {oneLine:buttons.every(button=>Math.abs(button.getBoundingClientRect().top-first.top)<1),scrollable:el.scrollWidth>el.clientWidth,lastVisible:last.left>=bar.left&&last.right<=bar.right+1};
 });
 expect(await measure()).toMatchObject({oneLine:true,scrollable:true});
 const headings=['Company & Payslip','Salary Structure','Deductions & Statutory','Income Tax & IDs','Payroll Rules','Employee Salaries','Pay Items'];
 for(const label of headings){
  const link=nav.getByRole('button',{name:label,exact:true});
  await link.click();
  await expect(link).toHaveAttribute('aria-current','page');
  expect(await activeStyle()).toEqual(textAndIconOnly);
  await expect(page.locator('.payroll-setup-header').getByRole('heading',{name:label,exact:true})).toBeVisible();
  expect(await measure()).toMatchObject({oneLine:true,scrollable:true});
 }
 await expect.poll(async()=> (await measure()).lastVisible).toBe(true);
 await page.reload();
 await expect.poll(async()=> (await measure()).lastVisible).toBe(true);
 await page.goBack();
 await expect(page.locator('.payroll-setup-header').getByRole('heading',{name:'Employee Salaries'})).toBeVisible();
 await nav.getByRole('button',{name:'Company & Payslip',exact:true}).click();
 const legal=page.getByLabel('Legal company name');
 await expect(legal).toHaveValue('Fixture Company');
 await legal.fill('Updated Fixture Company');
 await page.getByRole('button',{name:'Save payroll setup'}).click();
 await expect.poll(()=>writes.length).toBe(1);
 expect(writes[0].expectedId).toBe('settings-1');
 expect(writes[0].value.company.legalName).toBe('Updated Fixture Company');
 await page.reload();
 await expect(legal).toHaveValue('Updated Fixture Company');
 for(const width of [320,1280]){
  await page.setViewportSize({width,height:860});
  expect((await measure()).oneLine).toBe(true);
 }
 await nav.getByRole('button',{name:'Payment Settings',exact:true}).click();
 await expect(page.getByRole('group',{name:'Direct salary payouts'})).toBeVisible();
 await nav.getByRole('button',{name:'Reconciliation',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Payment reconciliation'})).toBeVisible();
 await nav.getByRole('button',{name:'Payroll runs',exact:true}).click();
 await expect(page.getByRole('button',{name:'Prepare payroll',exact:true})).toBeVisible();
 expect(writes).toHaveLength(1);
});
