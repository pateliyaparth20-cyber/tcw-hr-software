import {expect,test} from '@playwright/test';

test('My Profile uses aligned, readable verification badges without changing the OTP flow',async({page})=>{
 const mobile=Boolean(process.env.VERIFY_PROFILE_MOBILE);if(mobile)await page.setViewportSize({width:390,height:844});
 const user={id:'verify-fixture',scope:'TENANT',role:mobile?'EMPLOYEE':'HR',name:'Alex Fixture',email:'alex@example.test',emailVerified:false,registeredMobile:'+91 90000 00123',roleName:'Workspace fixture',loginId:'FIX01',permissions:['profile:VIEW']};
 let requests=0,confirms=0;
 await page.addInitScript(()=>{
  localStorage.setItem('tcw_cookie_consent_v1','essential');
  sessionStorage.setItem('tcw_active_window_tenant','1');
 });
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/auth/me')return route.fulfill({json:{user,csrf:'fixture',company:{id:'verify-company',name:'Verify Fixture',code:'VERIFY',status:'ACTIVE',plan:'ENTERPRISE'}}});
  if(path==='/api/auth/profile')return route.fulfill({json:{user}});
  if(path==='/api/auth/profile-contact/request'){
   const data=route.request().postDataJSON();
   expect(data).toMatchObject({channel:'email',destination:'alex@example.test',currentPassword:'Fixture-password-1'});
   requests++;return route.fulfill({json:{id:'challenge-1',expiresInMinutes:10}});
  }
  if(path==='/api/auth/profile-contact/confirm'){
   const data=route.request().postDataJSON();
   expect(data).toMatchObject({channel:'email',destination:'alex@example.test',id:'challenge-1',code:'123456'});
   confirms++;user.emailVerified=true;return route.fulfill({json:{ok:true}});
  }
  return route.fulfill({json:{items:[]}});
 });
 await page.goto('/profile?proxy=1');
 const profile=page.getByRole('region',{name:'My profile',exact:true});
 await expect(profile.getByRole('heading',{name:'My profile',level:1})).toBeVisible();
 await expect(profile.getByText('Manage your personal details, photo, and contact information.',{exact:true})).toHaveCount(0);
 const account=profile.getByRole('region',{name:'Account details'});
 const contact=page.getByRole('region',{name:'Contact verification'});
 await expect(account.getByLabel('Full name')).toHaveValue('Alex Fixture');
 const email=contact.getByLabel('Email address',{exact:true}),phone=contact.getByLabel('WhatsApp mobile number',{exact:true});
 const emailField=contact.locator('.my-profile-contact').filter({has:page.getByLabel('Email address',{exact:true})}),phoneField=contact.locator('.my-profile-contact').filter({has:page.getByLabel('WhatsApp mobile number',{exact:true})});
 await expect(emailField.locator('.profile-verification-badge')).toHaveText('Unverified');
 await expect(phoneField.locator('.profile-verification-badge')).toHaveText('Verified');
 await expect(emailField.locator('.profile-verification-badge')).toHaveCSS('font-size','13px');
 const footer=emailField.locator('.profile-contact-foot');
 await expect(footer).toHaveAttribute('data-verification-state','unverified');
 await expect(footer.getByText('Unverified',{exact:true})).toBeVisible();
 await expect(footer.getByRole('button',{name:'Verify email',exact:true})).toBeVisible();
 const statusBox=(await footer.getByText('Unverified',{exact:true}).boundingBox())!;
 const buttonBox=(await footer.getByRole('button',{name:'Verify email',exact:true}).boundingBox())!;
 expect(Math.abs((statusBox.y+statusBox.height/2)-(buttonBox.y+buttonBox.height/2))).toBeLessThanOrEqual(2);
 const a=(await email.boundingBox())!,b=(await phone.boundingBox())!;
 if(!mobile){expect(Math.abs(a.y-b.y)).toBeLessThanOrEqual(2);expect(Math.abs(a.height-b.height)).toBeLessThanOrEqual(2);}
 else {expect(Math.abs(a.x-b.x)).toBeLessThanOrEqual(2);expect(b.y).toBeGreaterThan(a.y);}
 await expect(email).toHaveAccessibleDescription('Unverified');
 await contact.getByRole('button',{name:'Change number',exact:true}).click();
 await expect(phone).toBeFocused();
 expect(requests).toBe(0);
 await phone.fill('+919000000124');
 await expect(phoneField.locator('.profile-verification-badge')).toHaveText('Unverified');
 await expect(phoneField.getByRole('button',{name:'Verify new number'})).toBeVisible();
 await phone.fill('+919000000123');
 await expect(phoneField.locator('.profile-verification-badge')).toHaveText('Verified');
 await email.fill('bad-email');
 await emailField.getByRole('button',{name:'Verify email',exact:true}).click();
 await expect(emailField.getByRole('alert')).toHaveText('Enter a valid email address.');
 await email.fill('alex@example.test');
 await emailField.getByRole('button',{name:'Verify email',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Email OTP verification'});
 await expect(dialog).toBeVisible();
 await dialog.locator('input[type=password]').fill('Fixture-password-1');
 await dialog.getByRole('button',{name:'Send OTP',exact:true}).click();
 await dialog.getByLabel('Verification code',{exact:true}).fill('123456');
 await dialog.getByRole('button',{name:'Verify',exact:true}).click();
 await expect(dialog).toHaveCount(0);
 await expect(emailField.locator('.profile-verification-badge')).toHaveText('Verified');
 expect(requests).toBe(1);expect(confirms).toBe(1);
});
