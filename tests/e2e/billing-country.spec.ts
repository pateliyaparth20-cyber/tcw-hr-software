import {expect,test} from '@playwright/test';

test('billing country selects methods while checkout keeps the original charge denomination',async({page})=>{
 const id='11111111-1111-4111-8111-111111111111';
 const user={id:'billing-owner',scope:'TENANT',role:'COMPANY_OWNER',name:'Billing Fixture',permissions:['company:VIEW','company:EDIT']};
 const company={id:'billing-company',name:'Billing Fixture',code:'FIX',status:'ACTIVE',plan:'ENTERPRISE',currency:'USD',timezone:'Asia/Kolkata'};
 let country='IN';
 const writes:string[]=[];
 await page.addInitScript(()=>{localStorage.setItem('tcw_cookie_consent_v1','essential');sessionStorage.setItem('tcw_active_window_tenant','1');});
 await page.route('https://checkout.razorpay.com/**',r=>r.fulfill({contentType:'text/javascript',body:'window.Razorpay = function () { throw new Error("No payment in this test"); };'}));
 await page.route('**/api/**',r=>{
  const path=new URL(r.request().url()).pathname,method=r.request().method();
  if(path==='/api/auth/me')return r.fulfill({json:{user,company,csrf:'fixture'}});
  const contact={name:'Billing Fixture',phone:country==='IN'?'+919876543210':'+442079460958',email:'billing@example.test',address:'12 Synthetic Street'};
  if(path==='/api/subscription/checkout/'+id)return r.fulfill({json:{id,state:'READY',providerRef:'order_Fixture',kind:'ONETIME',mode:'TEST',planName:'GROWTH',cycle:'MONTHLY',amount:100000,subtotal:100000,tax:0,currency:'INR',customer:{billingContact:contact,billingDetailsSaved:true},market:{currency:'INR',billingCountry:country,methods:country==='IN'?['upi','card','netbanking','wallet']:['card']}}});
  if(path==='/api/company/billing-details'&&method==='PATCH'){
   country=r.request().postDataJSON().countryCode;writes.push(country);
   return r.fulfill({json:{billingContact:{...r.request().postDataJSON()}}});
  }
  if(path==='/api/subscription/gateway-status')return r.fulfill({json:{status:'PENDING'}});
  if(method!=='GET')throw new Error('Unexpected write to '+path);
  return r.fulfill({json:{items:[]}});
 });
 await page.setViewportSize({width:390,height:844});
 await page.goto('/subscription/payment/'+id+'?proxy=1');
 await expect(page.getByRole('radio',{name:/UPI/})).toBeVisible();
 await expect(page.getByText(/Due today \(INR\)/i)).toBeVisible();
 await page.getByRole('button',{name:'Edit',exact:true}).click();
 await page.getByLabel(/billing country/i).selectOption('GB');
 await page.getByLabel(/phone number/i).fill('+442079460958');
 await expect(page.getByRole('radio',{name:/UPI/})).toHaveCount(0);
 await expect(page.getByRole('radio',{name:/Card/})).toBeVisible();
 await page.getByRole('button',{name:/Save Details/i}).click();
 await expect(page.getByText('United Kingdom',{exact:true})).toBeVisible();
 expect(writes).toEqual(['GB']);
});
