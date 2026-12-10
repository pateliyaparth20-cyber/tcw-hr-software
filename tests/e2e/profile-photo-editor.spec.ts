import {expect,test} from '@playwright/test';

test('profile photo editor fits the entire portrait, supports zoom and drag, and rounds only after save',async({page})=>{
 const mobile=Boolean(process.env.PHOTO_EDITOR_MOBILE);
 if(mobile)await page.setViewportSize({width:390,height:844});
 const user={id:'profile-fixture',scope:'TENANT',role:mobile?'EMPLOYEE':'HR',name:'Profile Fixture',email:'profile-fixture@example.test',roleName:'Profile test',permissions:['profile:VIEW']};
 let avatar:string|null=null,patches=0;
 await page.addInitScript(()=>{
  localStorage.setItem('tcw_cookie_consent_v1','essential');
  sessionStorage.setItem('tcw_active_window_tenant','1');
 });
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/auth/me')return route.fulfill({json:{user:{...user,avatar},csrf:'fixture',company:{id:'profile-company',name:'Profile fixture',status:'ACTIVE',plan:'ENTERPRISE'}}});
  if(url.pathname==='/api/auth/profile'){
   if(route.request().method()==='PATCH'){avatar=route.request().postDataJSON().avatar;patches++;}
   return route.fulfill({json:{user:{...user,avatar}}});
  }
  return route.fulfill({json:{items:[]}});
 });
 await page.goto('/profile?proxy=1');
 const photo=await page.evaluate(()=>{
  const canvas=document.createElement('canvas');canvas.width=420;canvas.height=760;
  const g=canvas.getContext('2d')!;
  g.fillStyle='#196e30';g.fillRect(0,0,420,760);
  for(const [x,y,color] of [[0,0,'#ff0000'],[380,0,'#00ff00'],[0,720,'#0000ff'],[380,720,'#ffff00']] as const){g.fillStyle=color;g.fillRect(x,y,40,40);}
  return canvas.toDataURL('image/png').split(',')[1];
 });
 const file={name:'fixture-portrait.png',mimeType:'image/png',buffer:Buffer.from(photo,'base64')};
 const input=page.getByLabel('Choose profile photo');
 await input.setInputFiles(file);
 const dialog=page.getByRole('dialog',{name:'Adjust profile photo'});
 const canvas=dialog.getByRole('img',{name:'Square photo preview'});
 const zoom=dialog.getByLabel('Zoom',{exact:true});
 const horizontal=dialog.getByLabel('Horizontal position');
 const vertical=dialog.getByLabel('Vertical position');
 await expect(canvas).toBeVisible();
 await expect(canvas).not.toHaveCSS('border-radius','50%');
 await expect(dialog.locator('.photo-avatar-guide')).toBeVisible();
 expect(Number(await zoom.inputValue())).toBeGreaterThan(1.9);
 const filled=await canvas.evaluate((el:HTMLCanvasElement)=>{
  const ctx=el.getContext('2d')!;
  return [[1,1],[510,1],[1,510],[510,510]].every(([x,y])=>{
   const rgb=ctx.getImageData(x,y,1,1).data;
   return rgb[0]!==238||rgb[1]!==233||rgb[2]!==244;
  });
 });
 expect(filled).toBe(true);
 await dialog.getByRole('button',{name:'Fit photo'}).click();
 await expect(zoom).toHaveValue('1');
 const pixels=await canvas.evaluate((el:HTMLCanvasElement)=>{
  const ctx=el.getContext('2d')!,image=ctx.getImageData(0,0,512,512).data;
  const colors=new Set<string>();
  for(let y=0;y<512;y++)for(let x=0;x<512;x++){
   const i=(y*512+x)*4;
   if(Math.hypot(x-256,y-256)<255)colors.add(`${image[i]},${image[i+1]},${image[i+2]}`);
  }
  return ['255,0,0','0,255,0','0,0,255','255,255,0'].map(value=>colors.has(value));
 });
 expect(pixels).toEqual([true,true,true,true]);
 await dialog.getByRole('button',{name:'Zoom out',exact:true}).click();
 await expect(zoom).toHaveValue('0.75');
 await dialog.getByRole('button',{name:'Zoom in',exact:true}).click();
 await dialog.getByRole('button',{name:'Zoom in',exact:true}).click();
 await expect(zoom).toHaveValue('1.25');
 await horizontal.focus();await page.keyboard.press('ArrowRight');
 await expect(horizontal).toHaveValue('1');
 await vertical.focus();await page.keyboard.press('ArrowLeft');
 await expect(vertical).toHaveValue('-1');
 if(!mobile){
  const box=(await canvas.boundingBox())!;
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();
  await page.mouse.move(box.x+box.width/2+15,box.y+box.height/2+12,{steps:3});await page.mouse.up();
  await expect(horizontal).not.toHaveValue('1');
  await expect(vertical).not.toHaveValue('-1');
 }
 await dialog.getByRole('button',{name:'Fit photo'}).click();
 await expect(zoom).toHaveValue('1');await expect(horizontal).toHaveValue('0');await expect(vertical).toHaveValue('0');
 const image=page.locator('.my-profile-photo');
 await dialog.getByRole('button',{name:'Cancel'}).click();
 await expect(dialog).toHaveCount(0);
 await expect(image.locator('img')).toHaveCount(0);
 await input.setInputFiles(file);
 await dialog.getByRole('button',{name:'Use photo'}).click();
 await expect(dialog).toHaveCount(0);
 await expect(image).toHaveAttribute('data-photo-pending','true');
 await expect(image.locator('img')).not.toHaveCSS('border-radius','50%');
 expect(patches).toBe(0);
 await page.getByRole('button',{name:'Save profile changes'}).click();
 await expect(image).toHaveAttribute('data-photo-pending','false');
 await expect(image.locator('img')).toHaveCSS('border-radius','50%');
 expect(avatar).toMatch(/^data:image\/jpeg;base64,/);
 await expect.poll(()=>image.locator('img').evaluate((img:HTMLImageElement)=>[img.naturalWidth,img.naturalHeight])).toEqual([512,512]);
 expect(patches).toBe(1);
 await expect(page.getByRole('button',{name:'Adjust current photo'})).toHaveCount(0);
 await expect(page.getByLabel('Choose profile photo')).toHaveCount(1);
 await input.setInputFiles(file);
 await expect(dialog).toBeVisible();
 expect(Number(await zoom.inputValue())).toBeGreaterThan(1.9);
 await dialog.getByRole('button',{name:'Cancel'}).click();
 expect(patches).toBe(1);
});
