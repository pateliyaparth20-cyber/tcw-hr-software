import {expect,test} from '@playwright/test';

test('Sign Up uses one verification step and keeps both contact fields free of status icons',async({page})=>{
 const sends:{ownerEmail:string;phone:string;allowWhatsAppCode:boolean}[]=[];
 const submissions:any[]=[];
 await page.addInitScript(()=>localStorage.setItem('tcw_cookie_consent_v1','essential'));
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname,method=route.request().method();
  if(path==='/api/auth/signup-verification'){
   if(method==='GET')return route.fulfill({json:{required:true}});
   sends.push(route.request().postDataJSON());
   return route.fulfill({json:{id:'00000000-0000-4000-8000-00000000000'+sends.length,resendAfterSeconds:60}});
  }
  if(path==='/api/auth/signup'&&method==='POST'){
   const data=route.request().postDataJSON();submissions.push(data);
   if(data.verification?.emailCode!=='123456'||data.verification?.whatsappCode!=='654321')return route.fulfill({status:400,json:{message:'The WhatsApp verification code is incorrect.'}});
   return route.fulfill({json:{ok:true}});
  }
  return route.fulfill({json:{items:[]}});
 });
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/signup');
 const signup=page.getByRole('form',{name:'Company signup'});
 const email=signup.getByLabel('Email address',{exact:true}),phone=signup.getByLabel('Mobile number',{exact:true});
 const continueSignup=signup.getByRole('button',{name:'Create Account',exact:true});
 const dialog=page.getByRole('dialog',{name:'OTP verification',exact:true});
 await expect(continueSignup).toBeVisible();
 await expect(signup.getByRole('combobox',{name:'Trial Plan'})).toHaveCount(0);
 await expect(signup.getByText('Verify Your Email and WhatsApp Number to Finish.',{exact:true})).toHaveCount(0);
 await expect(signup.locator('.signup-contact-field button')).toHaveCount(1);
 await expect(signup.locator('.signup-contact-field button')).toHaveAccessibleName('Country code: India +91');
 await signup.getByLabel('Company name',{exact:true}).fill('Synthetic Trial');
 await signup.getByLabel('HR admin name',{exact:true}).fill('Synthetic Owner');
 await email.fill('first@example.test');
 const india=signup.getByRole('button',{name:'Country code: India +91',exact:true});
 await expect(india.locator('svg').first()).toBeVisible();
 await india.click();
 const picker=page.getByRole('dialog',{name:'Choose country code'});
 await picker.getByLabel('Search countries or dialing codes').fill('United Kingdom');
 await picker.getByRole('button',{name:'United Kingdom +44',exact:true}).click();
 await expect(signup.getByRole('button',{name:'Country code: United Kingdom +44',exact:true})).toBeVisible();
 await phone.fill('07911123456');
 await continueSignup.click();
 await expect(signup.getByText('Accept the Terms and Privacy notice to start a trial.',{exact:true})).toBeVisible();
 expect(sends).toHaveLength(0);
 await signup.getByRole('checkbox',{name:'I agree to the Terms and Privacy notice.'}).check();
 await signup.getByRole('checkbox',{name:/may contact me/}).check();
 for(const width of [390,320]){
  await page.setViewportSize({width,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  expect(await phone.evaluate(input=>input.clientWidth)).toBeGreaterThanOrEqual(100);
 }
 await continueSignup.click();
 await expect(dialog).toBeVisible();
 expect(sends).toHaveLength(0);
 await dialog.getByRole('button',{name:'Send OTP',exact:true}).click();
 await expect(dialog.getByLabel('Email code',{exact:true})).toBeVisible();
 expect(sends).toEqual([{ownerEmail:'first@example.test',phone:'+447911123456',allowWhatsAppCode:true}]);
 expect(submissions).toHaveLength(0);
 await page.keyboard.press('Escape');
 await expect(dialog).toHaveCount(0);
 await continueSignup.click();
 await expect(dialog.getByLabel('WhatsApp code',{exact:true})).toBeVisible();
 expect(sends).toHaveLength(1);
 await page.keyboard.press('Escape');
 await email.fill('corrected@example.test');
 await phone.fill('+919000000123');
 await expect(india).toBeVisible();
 await expect(phone).toHaveValue('9000000123');
 await continueSignup.click();
 await dialog.getByRole('button',{name:'Send OTP',exact:true}).click();
 await expect(dialog.getByLabel('Email code',{exact:true})).toBeVisible();
 expect(sends[1]).toEqual({ownerEmail:'corrected@example.test',phone:'+919000000123',allowWhatsAppCode:true});
 await dialog.getByRole('button',{name:'Verify and Create Account'}).click();
 await expect(dialog.getByRole('alert')).toHaveText('Enter both six-digit verification codes.');
 expect(submissions).toHaveLength(0);
 await dialog.getByLabel('Email code',{exact:true}).fill('123456');
 await dialog.getByLabel('WhatsApp code',{exact:true}).fill('000000');
 await dialog.getByRole('button',{name:'Verify and Create Account'}).click();
 await expect(dialog.getByRole('alert')).toHaveText('The WhatsApp verification code is incorrect.');
 await dialog.getByLabel('WhatsApp code',{exact:true}).fill('654321');
 await dialog.getByRole('button',{name:'Verify and Create Account'}).click();
 await expect(page.getByRole('heading',{name:'Check your email for login details'})).toBeVisible();
 expect(submissions).toHaveLength(2);
 expect(submissions[1]).not.toHaveProperty('plan');
 await page.getByRole('button',{name:'Sign In to Choose a Plan'}).click();
 await expect.poll(()=>new URL(page.url()).searchParams.get('next')).toBe('/subscription?trialSetup=1');
 expect(submissions[1]).toMatchObject({companyName:'Synthetic Trial',ownerEmail:'corrected@example.test',phone:'+919000000123',acceptTerms:true,contactConsent:true,verification:{id:'00000000-0000-4000-8000-000000000002',emailCode:'123456',whatsappCode:'654321'}});
});

test('Trial review is shown only after sign-in and never starts a payment',async({page})=>{
 const writes:string[]=[];
 const trialEnd=new Date(Date.now()+3*86400000).toISOString();
 const company={id:'trial-company',code:'TCW-QA',name:'Synthetic Workspace',status:'TRIAL',plan:'STARTER',currency:'INR',expiresAt:trialEnd};
 const user={id:'trial-admin',scope:'TENANT',role:'HR_ADMIN',name:'Synthetic Admin',email:'qa@example.test',permissions:['dashboard:VIEW','company:VIEW','company:EDIT','subscription:VIEW']};
 await page.addInitScript(()=>{localStorage.setItem('tcw_cookie_consent_v1','essential');sessionStorage.setItem('tcw_active_window_tenant','1')});
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname,method=route.request().method();
  if(method!=='GET')writes.push(path);
  if(path==='/api/auth/me')return route.fulfill({json:{user,company,csrf:'qa'}});
  if(path==='/api/subscription')return route.fulfill({json:{company,plans:[{name:'STARTER',monthlyPrice:10000},{name:'GROWTH',monthlyPrice:20000},{name:'ENTERPRISE',monthlyPrice:30000}],gstPercent:18,pricesIncludeGst:false,gateway:{configured:true,autoPayEnabled:true}}});
  return route.fulfill({json:{items:[]}});
 });
 await page.setViewportSize({width:390,height:844});
 await page.goto('/subscription?trialSetup=1&proxy=1');
 const review=page.getByRole('region',{name:'Choose a Plan',exact:true});
 await expect(review).toBeVisible();
 await expect(review.getByText('₹0.00',{exact:true})).toBeVisible();
 await review.getByRole('radio',{name:/Growth/}).check();
 await expect(review.getByRole('status')).toContainText('Growth: ₹236.00 / Month After Trial');
 await expect(review.getByRole('status')).toContainText('Your Current Plan Is Unchanged');
 await expect(review.locator('button')).toHaveCount(1);
 await expect(review.getByRole('button',{name:/autopay|pay now/i})).toHaveCount(0);
 await page.setViewportSize({width:320,height:844});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 await review.getByRole('button',{name:'Continue to Workspace'}).click();
 await page.waitForURL('**/dashboard');
 expect(writes).toEqual([]);
});
