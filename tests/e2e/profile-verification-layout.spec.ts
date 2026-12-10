import {expect,test} from '@playwright/test';

test('My Profile updates a number only after OTP using one verification icon',async({page})=>{
 const mobile=Boolean(process.env.VERIFY_PROFILE_MOBILE);
 if(mobile)await page.setViewportSize({width:390,height:844});
 const user={id:'verify-fixture',scope:'TENANT',role:mobile?'EMPLOYEE':'HR',name:'Alex Fixture',email:'alex@example.test',emailVerified:false,registeredMobile:'+91 90000 00123',roleName:'Workspace fixture',loginId:'FIX01',permissions:['profile:VIEW']};
 const deliveries:{channel:string;destination:string}[]=[];
 let confirms=0,profileSaves=0;
 await page.addInitScript(()=>{
  localStorage.setItem('tcw_cookie_consent_v1','essential');
  sessionStorage.setItem('tcw_active_window_tenant','1');
 });
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/auth/me')return route.fulfill({json:{user,csrf:'fixture',company:{id:'verify-company',name:'Verify Fixture',code:'VERIFY',status:'ACTIVE',plan:'ENTERPRISE'}}});
  if(path==='/api/auth/profile'){
   if(route.request().method()==='PATCH'){
    expect(Object.keys(route.request().postDataJSON()).sort()).toEqual(['avatar','dateOfBirth','name']);
    profileSaves++;
   }
   return route.fulfill({json:{user}});
  }
  if(path==='/api/auth/profile-contact/request'){
   const data=route.request().postDataJSON();
   expect(data.currentPassword).toBe('Fixture-password-1');
   deliveries.push({channel:data.channel,destination:data.destination});
   return route.fulfill({json:{id:'challenge-1',expiresInMinutes:10}});
  }
  if(path==='/api/auth/profile-contact/confirm'){
   const data=route.request().postDataJSON();
   if(data.channel==='whatsapp'){
    expect(data).toMatchObject({destination:'+447911123456',id:'challenge-1'});
    expect(user.registeredMobile).toBe('+91 90000 00123');
    if(data.code==='000000')return route.fulfill({status:400,json:{message:'The verification code is incorrect.'}});
    expect(data.code).toBe('654321');
    user.registeredMobile=data.destination;
    return route.fulfill({json:{verified:true}});
   }
   expect(data).toMatchObject({channel:'email',destination:'alex@example.test',id:'challenge-1',code:'123456'});
   confirms++;user.emailVerified=true;return route.fulfill({json:{ok:true}});
  }
  return route.fulfill({json:{items:[]}});
 });
 await page.goto('/profile?proxy=1');
 const profile=page.getByRole('region',{name:'My profile',exact:true});
 await expect(profile.getByRole('heading',{name:'My profile',level:1})).toBeVisible();
 await expect(profile.getByText('Manage your personal details, photo, and contact information.',{exact:true})).toHaveCount(0);
 await expect(profile.getByText('Verify your email and WhatsApp number separately.',{exact:true})).toHaveCount(0);
 await expect(profile.getByRole('region',{name:'Account details'}).getByLabel('Full name')).toHaveValue('Alex Fixture');
 const contact=page.getByRole('region',{name:'Contact verification'});
 const email=contact.getByLabel('Email address',{exact:true}),phone=contact.getByLabel('WhatsApp mobile number',{exact:true});
 const emailBox=contact.locator('.profile-contact-control').filter({has:page.getByLabel('Email address',{exact:true})});
 const phoneBox=contact.locator('.profile-contact-control').filter({has:page.getByLabel('WhatsApp mobile number',{exact:true})});
 await expect(emailBox.locator('[data-state]')).toHaveAttribute('data-state','unverified');
 await expect(phoneBox.locator('[data-state]')).toHaveAttribute('title','Verified');
 await expect(emailBox.getByRole('button',{name:'Verify email',exact:true})).toBeVisible();
 await expect(emailBox.getByRole('button',{name:'Verify email',exact:true})).toHaveText('');
 await expect(email).toHaveAccessibleDescription('Unverified');
 await expect(emailBox.locator('[data-state]')).toHaveCSS('color','rgb(151, 96, 0)');
 await expect(emailBox.locator('[data-state=unverified] svg.lucide-circle-alert')).toHaveCount(1);
 await expect(emailBox.locator('.profile-contact-icons button')).toHaveCount(2);
 await expect(phoneBox.locator('[data-state]')).toHaveCSS('color','rgb(23, 107, 70)');
 await expect(emailBox.getByRole('button',{name:'Verify email',exact:true})).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
 await expect(phone).toHaveValue('9000000123');
 const a=(await emailBox.boundingBox())!,b=(await phoneBox.boundingBox())!;
 if(!mobile){expect(Math.abs(a.y-b.y)).toBeLessThanOrEqual(2);expect(Math.abs(a.height-b.height)).toBeLessThanOrEqual(2);}
 else{expect(Math.abs(a.x-b.x)).toBeLessThanOrEqual(2);expect(b.y).toBeGreaterThan(a.y);}
 await emailBox.getByRole('button',{name:'Change email',exact:true}).click();
 await expect(email).toBeFocused();
 await phoneBox.getByRole('button',{name:'Change number',exact:true}).click();
 await expect(phone).toBeFocused();
 const india=phoneBox.getByRole('button',{name:'Country code: India +91',exact:true});
 await expect(india.locator('svg[viewBox]').first()).toBeVisible();
 await india.click();
 const countries=page.getByRole('dialog',{name:'Choose country code'});
 await countries.getByLabel('Search countries or dialing codes').fill('United Kingdom');
 await countries.getByRole('button',{name:'United Kingdom +44',exact:true}).click();
 await expect(countries).toHaveCount(0);
 await expect(phoneBox.getByRole('button',{name:'Country code: United Kingdom +44'})).toBeVisible();
 await phone.fill('07911123456');
 await expect(phoneBox.locator('[data-state]')).toHaveAttribute('data-state','unverified');
 await expect(phoneBox.getByRole('button',{name:'Change number',exact:true})).toBeVisible();
 await expect(phoneBox.getByRole('button',{name:'Verify new number'})).toHaveCSS('color','rgb(151, 96, 0)');
 await expect(phoneBox.locator('[data-state=unverified] svg.lucide-circle-alert')).toHaveCount(1);
 await expect(phoneBox.locator('.profile-contact-icons button')).toHaveCount(2);
 await profile.getByRole('button',{name:'Save profile changes',exact:true}).click();
 await expect.poll(()=>profileSaves).toBe(1);
 expect(user.registeredMobile).toBe('+91 90000 00123');
 if(mobile){
  expect(await phone.evaluate(input=>input.clientWidth)).toBeGreaterThanOrEqual(100);
  expect(await phoneBox.evaluate(field=>field.scrollWidth)).toBeLessThanOrEqual(Math.ceil((await phoneBox.boundingBox())!.width));
 }
 await phoneBox.getByRole('button',{name:'Verify new number'}).click();
 const whatsApp=page.getByRole('dialog',{name:'WhatsApp OTP verification'});
 await whatsApp.locator('input[type=password]').fill('Fixture-password-1');
 await whatsApp.getByRole('button',{name:'Send OTP',exact:true}).click();
 await expect(whatsApp.getByLabel('Verification code',{exact:true})).toBeVisible();
 expect(deliveries).toContainEqual({channel:'whatsapp',destination:'+447911123456'});
 await page.keyboard.press('Escape');
 await expect(whatsApp).toHaveCount(0);
 await expect(india).toBeVisible();
 await expect(phone).toHaveValue('9000000123');
 await expect(phoneBox.locator('[data-state]')).toHaveAttribute('title','Verified');
 await phone.fill('+447911123456');
 await phoneBox.getByRole('button',{name:'Verify new number'}).click();
 await whatsApp.locator('input[type=password]').fill('Fixture-password-1');
 await whatsApp.getByRole('button',{name:'Send OTP',exact:true}).click();
 const whatsappCode=whatsApp.getByLabel('Verification code',{exact:true});
 const whatsappVerify=whatsApp.getByRole('button',{name:'Verify',exact:true});
 await whatsappCode.fill('000000');
 await whatsappVerify.click();
 await expect(whatsApp.getByRole('alert')).toHaveText('The verification code is incorrect.');
 expect(user.registeredMobile).toBe('+91 90000 00123');
 await whatsappCode.fill('654321');
 await whatsappVerify.click();
 await expect(whatsApp).toHaveCount(0);
 await expect(phoneBox.locator('[data-state]')).toHaveAttribute('title','Verified');
 await expect(phone).toHaveValue('7911123456');
 expect(user.registeredMobile).toBe('+447911123456');

 await email.fill('bad-email');
 await emailBox.getByRole('button',{name:'Verify email',exact:true}).click();
 await expect(contact.getByRole('alert')).toHaveText('Enter a valid email address.');
 await email.fill('alex@example.test');
 await emailBox.getByRole('button',{name:'Verify email',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Email OTP verification'});
 await expect(dialog).toBeVisible();
 await dialog.locator('input[type=password]').fill('Fixture-password-1');
 await dialog.getByRole('button',{name:'Send OTP',exact:true}).click();
 await dialog.getByLabel('Verification code',{exact:true}).fill('123456');
 await dialog.getByRole('button',{name:'Verify',exact:true}).click();
 await expect(dialog).toHaveCount(0);
 await expect(emailBox.locator('[data-state]')).toHaveAttribute('title','Verified');
 expect(deliveries).toContainEqual({channel:'email',destination:'alex@example.test'});
 expect(confirms).toBe(1);
 await expect(emailBox.getByRole('button',{name:'Verify email',exact:true})).toHaveCount(0);
 await emailBox.getByRole('button',{name:'Change email',exact:true}).click();
 await expect(email).toBeFocused();
 await email.fill('updated@example.test');
 await expect(emailBox.getByRole('button',{name:'Verify new email',exact:true})).toBeVisible();
});
