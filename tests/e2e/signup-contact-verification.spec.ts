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
 await expect(continueSignup).toHaveAccessibleDescription('Verify Your Email and WhatsApp Number to Finish.');
 await expect(signup.getByText('3-Day Trial',{exact:true})).toBeVisible();
 const plan=signup.getByRole('combobox',{name:'Trial Plan',exact:true});
 await expect(plan).toHaveValue('STARTER');
 await expect(plan.locator('option')).toHaveText(['Starter','Growth','Enterprise']);
 await plan.selectOption('GROWTH');
 await expect(signup.locator('.signup-trial svg')).toHaveCount(3);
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
 await expect(signup.getByRole('alert')).toContainText('Accept the Terms');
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
 expect(submissions[1]).toMatchObject({companyName:'Synthetic Trial',plan:'GROWTH',ownerEmail:'corrected@example.test',phone:'+919000000123',acceptTerms:true,contactConsent:true,verification:{id:'00000000-0000-4000-8000-000000000002',emailCode:'123456',whatsappCode:'654321'}});
});
