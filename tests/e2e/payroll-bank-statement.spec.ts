import {expect,test} from '@playwright/test';

test('Payroll reconciliation previews a statement locally on desktop and phone',async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('tcw_cookie_consent_v1','essential');
    sessionStorage.setItem('tcw_active_window_tenant','1');
  });
  let writeRequests=0;
  const rows=['Matched','Mismatch','Missing'].map((name,index)=>({
    id:'payout-'+index,runId:'run',employeeName:name+' Employee',employeeCode:'EMP'+index,month:'2026-11',
    amount:125050,provider:'MANUAL',mode:'UPI',status:'PAID',reference:'UTR-'+index,utr:'UTR-'+index,
  }));
  await page.route('**/api/**',route=>{
    const pathname=new URL(route.request().url()).pathname;
    if(route.request().method()!=='GET')writeRequests++;
    if(pathname==='/api/auth/me')return route.fulfill({json:{
      user:{id:'fixture',name:'Fixture HR',scope:'TENANT',role:'HR',permissions:['payroll:VIEW']},
      company:{id:'fixture-company',name:'Fixture HR',code:'FIXTURE',plan:'ENTERPRISE',status:'ACTIVE',currency:'INR'},csrf:'sample',
    }});
    return route.fulfill({json:{items:pathname==='/api/payout-reconciliation'?rows:[]}});
  });
  await page.goto('/payroll?proxy=1&tab=reconciliation');
  const preview=page.getByRole('region',{name:'Bank Statement Match',exact:true});
  await expect(preview).toBeVisible();
  const file=preview.getByLabel('Bank Statement CSV',{exact:true});
  const compare=preview.getByRole('button',{name:'Compare Statement',exact:true});
  await expect(preview.getByLabel('Payroll Month',{exact:true})).toHaveValue('2026-11');
  await file.setInputFiles({name:'synthetic.csv',mimeType:'text/csv',buffer:Buffer.from('UTR,Debit Amount\n utr-0 ,1250.50\nUTR-1,1250.51\nUNRELATED,30.00')});
  await compare.click();
  const table=preview.getByRole('table',{name:'Bank Statement Comparison Results',exact:true});
  for(const label of ['Matched','Amount Mismatch','Missing In Payroll','Missing In Statement']){
    await expect(table.getByText(label,{exact:true})).toBeVisible();
  }
  await expect(table.getByRole('row').filter({hasText:'Mismatch Employee'})).toContainText('1,250.51');
  await page.setViewportSize({width:390,height:844});
  await expect(preview.getByRole('combobox',{name:'Match Status',exact:true})).toBeVisible();
  await preview.getByRole('combobox',{name:'Match Status',exact:true}).selectOption('Amount Mismatch');
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(table.getByText('Amount Mismatch',{exact:true})).toBeVisible();
  expect(await preview.evaluate(el=>el.getBoundingClientRect().right<=window.innerWidth+1)).toBe(true);
  await preview.getByRole('button',{name:'Clear File',exact:true}).click();
  await expect(table).toHaveCount(0);
  await file.setInputFiles({name:'bad.csv',mimeType:'text/csv',buffer:Buffer.from('Reference,Amount\nWRONG,2.01')});
  await compare.click();
  await expect(preview.getByRole('alert')).toContainText('one UTR column and one Debit Amount column');
  expect(writeRequests).toBe(0);
});
