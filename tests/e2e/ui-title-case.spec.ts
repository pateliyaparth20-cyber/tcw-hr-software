import {expect,test} from '@playwright/test';
const flavor=process.env.TCW_TEST_PORTAL??'hr';
const admin=flavor==='admin',role=admin?'SUPER_ADMIN':flavor==='employee'?'EMPLOYEE':'HR_ADMIN';
const name='mira van den berg',email='mira.Dev+qa@example.test';
const user={id:'case-fixture',scope:admin?'PLATFORM':'TENANT',role,name,email,loginId:'qaFiXtUrE',employeeId:'case-employee',permissions:admin?['companies:VIEW','system:VIEW']:['self:VIEW','leave:VIEW','payroll:VIEW']};
const company={id:'case-company',code:'QC',name:'studio north',status:'ACTIVE',plan:'ENTERPRISE',timezone:'Asia/Kolkata',currency:'INR'};

test('UI labels use Title Case without changing names, email or input values',async({page})=>{
 await page.addInitScript(()=>{
   localStorage.setItem('tcw_cookie_consent_v1','essential');
   sessionStorage.setItem('tcw_active_window_tenant','1');
 });
 await page.route('**/api/**',r=>{
   const pathname=new URL(r.request().url()).pathname;
   if(pathname==='/api/auth/me')return r.fulfill({status:401,json:{message:'Sign In Required'}});
   return r.fulfill({json:{items:[]}});
 });
 await page.setViewportSize({width:390,height:844});
 await page.goto(admin?'/admin-login':'/login');
 const title=page.locator('.entry-card h2');
 await expect(title).toBeVisible();
 expect(await title.evaluate(el=>getComputedStyle(el).textTransform)).toBe('capitalize');
 const login=page.locator('input[name="username"]');
 await expect(login).toBeVisible();
 await login.fill(email);
 expect(await login.evaluate(el=>getComputedStyle(el).textTransform)).toBe('none');
 await expect(login).toHaveValue(email);
 expect(await login.locator('xpath=ancestor::label[1]').evaluate(el=>getComputedStyle(el).textTransform)).toBe('capitalize');
 await page.unroute('**/api/**');
 await page.route('**/api/**',r=>{
   const pathname=new URL(r.request().url()).pathname;
   if(pathname==='/api/auth/me')return r.fulfill({json:{user,csrf:'fixture',company:admin?null:company}});
   if(pathname==='/api/auth/profile')return r.fulfill({json:{user}});
   return r.fulfill({json:{items:[]}});
 });
 await page.setViewportSize({width:1280,height:860});
 if(admin){
   await page.goto('/companies?proxy=1');
   const nav=page.getByRole('navigation',{name:'Main navigation'});
   await expect(nav).toHaveCount(1);
   expect(await nav.locator('a[href="/companies"]').evaluate(el=>getComputedStyle(el).textTransform)).toBe('capitalize');
 }else{
   await page.goto('/profile?proxy=1');
   const owner=page.locator('.my-profile-identity h2');
   await expect(owner).toHaveText(name);
   expect(await owner.evaluate(el=>getComputedStyle(el).textTransform)).toBe('none');
   const profile=page.getByRole('heading',{name:/my profile/i,level:1}).first();
   await expect(profile).toBeVisible();
   expect(await profile.evaluate(el=>getComputedStyle(el).textTransform)).toBe('capitalize');
 }
});
