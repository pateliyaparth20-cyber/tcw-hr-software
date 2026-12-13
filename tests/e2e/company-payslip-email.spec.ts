import {expect,test} from '@playwright/test';
import {defaultPayrollSettings} from '../../packages/workforce-rules';

test('company payslip email starts off and requires a separate confirmation',async({page})=>{
 test.setTimeout(120000);
 await page.addInitScript(()=>{
  localStorage.setItem('tcw_cookie_consent_v1','essential');
  sessionStorage.setItem('tcw_active_window_tenant','1');
 });
 let config:{enabled:boolean;revision:string|null;serviceReady:boolean}={enabled:false,revision:null,serviceReady:true};
 const changes:any[]=[];
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/auth/me')return route.fulfill({json:{
   user:{id:'fixture',name:'Fixture HR',scope:'TENANT',role:'HR_ADMIN',permissions:['payroll:VIEW','payroll:APPROVE','payroll:MANAGE','company:EDIT']},
   company:{id:'fixture-company',name:'Fixture HR',code:'FIXTURE',plan:'ENTERPRISE',status:'ACTIVE',currency:'INR'},csrf:'fixture-token',
  }});
  if(path==='/api/payroll-settings')return route.fulfill({json:{id:'fixture',value:defaultPayrollSettings}});
  if(path==='/api/payroll/payslip-email-settings'){
   if(route.request().method()==='PATCH'){
    const change=route.request().postDataJSON();changes.push(change);
    config={...config,enabled:change.enabled,revision:'00000000-0000-4000-8000-00000000000'+changes.length};
   }
   return route.fulfill({json:config});
  }
  return route.fulfill({json:{items:[]}});
 });
 await page.goto('/payroll?proxy=1&tab=company');
 const panel=page.getByRole('region',{name:'Payslip Email',exact:true});
 await expect(panel.getByText('Off',{exact:true})).toBeVisible();
 await panel.getByRole('button',{name:'Turn On',exact:true}).click();
 let dialog=page.getByRole('dialog',{name:'Turn On Payslip Email?'});
 await expect(dialog).toBeVisible();
 await dialog.getByRole('button',{name:'Cancel'}).click();
 await expect(dialog).toHaveCount(0);expect(changes).toEqual([]);
 await panel.getByRole('button',{name:'Turn On',exact:true}).click();
 await dialog.getByRole('button',{name:'Turn On',exact:true}).click();
 await expect(panel.getByText('On',{exact:true})).toBeVisible();
 await page.setViewportSize({width:390,height:844});
 expect(await panel.evaluate(el=>el.getBoundingClientRect().right<=window.innerWidth+1)).toBe(true);
 await panel.getByRole('button',{name:'Turn Off',exact:true}).click();
 dialog=page.getByRole('dialog',{name:'Turn Off Payslip Email?'});
 await expect(dialog).toBeVisible();
 await dialog.getByRole('button',{name:'Turn Off',exact:true}).click();
 await expect(panel.getByText('Off',{exact:true})).toBeVisible();
 expect(changes).toEqual([{enabled:true,expectedRevision:null,confirm:true},{enabled:false,expectedRevision:'00000000-0000-4000-8000-000000000001',confirm:true}]);
});
