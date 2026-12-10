import {expect,test} from '@playwright/test';

test('company admins choose either payout provider without activating it by default',async({page})=>{
 const user={id:'hr-fixture',scope:'TENANT',role:'HR_ADMIN',name:'Payroll Tester',loginId:'FIX01',permissions:['payroll:VIEW','payroll:APPROVE','company:EDIT']};
 const company={id:'pay-fixture',name:'Payroll Fixture',code:'FIX',status:'ACTIVE',plan:'ENTERPRISE',timezone:'Asia/Kolkata',currency:'INR'};
 let connection:any=null;
 let bankConnectors:{code:string;label:string}[]=[];
 const puts:any[]=[];
 await page.addInitScript(()=>{
  localStorage.setItem('tcw_cookie_consent_v1','essential');
  sessionStorage.setItem('tcw_active_window_tenant','1');
 });
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname,method=route.request().method();
  if(path==='/api/auth/me')return route.fulfill({json:{user,csrf:'fixture',company}});
  if(path==='/api/payroll-payment-settings'){
   if(method==='PUT'){
    const {credentials,expectedRevision,confirm,...settings}=route.request().postDataJSON();
    puts.push({credentials,expectedRevision,confirm,...settings});
    connection={...settings,hasCredentials:!!credentials,revision:expectedRevision+1};
    return route.fulfill({json:connection});
   }
   return route.fulfill({json:{connection,secureStorageReady:true,timezone:company.timezone,bankConnectors}});
  }
  if(method!=='GET')throw new Error('Unexpected write to '+path);
  return route.fulfill({json:{items:[]}});
 });
 await page.setViewportSize({width:390,height:844});
 await page.goto('/payroll?tab=payments&proxy=1');
 const direct=page.getByRole('group',{name:'Direct salary payouts'});
 const razor=direct.getByRole('button',{name:/RazorpayX/});
 const bank=direct.getByRole('button',{name:/Bank API/});
 const save=page.getByRole('button',{name:'Save company payment settings'});
 const auth=page.getByLabel('I am authorized to change this company’s payment settings.');
 const live=page.getByLabel('Enable live salary payouts.',{exact:false});
 await expect(razor).toHaveAttribute('aria-pressed','false');
 await expect(bank).toHaveAttribute('aria-pressed','false');
 await expect(page.getByRole('group',{name:'Pay outside payroll'})).toBeVisible();
 await expect(save).toHaveCount(0);
 await razor.click();
 await expect(page.getByRole('heading',{name:'RazorpayX setup'})).toBeVisible();
 await expect(live).not.toBeChecked();
 await expect(live).toBeDisabled();
 await page.getByLabel('API key ID').fill('fixture_key');
 await auth.check();
 await expect(save).toBeDisabled();
 await bank.click();
 await expect(page.getByText(/No bank connector is installed\./)).toBeVisible();
 await expect(page.getByLabel('API key ID')).toHaveCount(0);
 await expect(auth).not.toBeChecked();
 await expect(live).toBeDisabled();
 await auth.check();
 await save.click();
 await expect(page.getByRole('heading',{name:'Bank API setup'})).toBeVisible();
 await expect(auth).not.toBeChecked();
 expect(puts[0]).toMatchObject({provider:'BANK_API',enabled:false,expectedRevision:0,confirm:true});
 expect(puts[0]?.credentials).toBeUndefined();
 bankConnectors=[{code:'FIXBANK',label:'Fixture Bank'}];
 await page.reload();
 await expect(bank).toHaveAttribute('aria-pressed','true');
 await expect(page.getByLabel('Bank connector')).toHaveValue('');
 await page.getByLabel('Bank connector').selectOption('FIXBANK');
 await expect(page.getByLabel('Bank corporate ID')).toBeVisible();
 await expect(page.getByLabel('API key ID')).toHaveValue('');
 await expect(live).not.toBeChecked();
 await razor.click();
 await expect(page.getByLabel('Bank corporate ID')).toHaveCount(0);
 await expect(page.getByLabel('API key ID')).toHaveValue('');
 await auth.check();
 await save.click();
 await expect(auth).not.toBeChecked();
 expect(puts[1]).toMatchObject({provider:'RAZORPAYX',enabled:false,expectedRevision:1,confirm:true});
 expect(puts[1]?.credentials).toBeUndefined();
});
