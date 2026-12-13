import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {embeddedDatabase} from '../helpers/database';
import {SubscriptionGateway,billingQuote,addBillingMonths} from '../../apps/api/src/subscription-gateway';
import {roleDefinitions} from '../../packages/permissions';
import {DataService} from '../../apps/api/src/data';
import {createApp} from '../../apps/api/src/app';
import {subscriptionInvoice} from '../../apps/api/src/subscription-invoices';
import {syncRenewalInvoices,renewalInvoiceNumber} from '../../apps/api/src/subscription-renewal';

test('subscription gateway verifies money, tenant boundaries, renewals and raw webhooks',async t=>{
 process.env.CONFIG_ENCRYPTION_KEY='synthetic-subscription-test-key-at-least-32-characters';process.env.NODE_ENV='test';
 const f=await embeddedDatabase(),db=f.db,secret='synthetic_api_secret_123',webhookSecret='synthetic_webhook_secret_123',payments:Record<string,any>={},invoices:Record<string,any>={},subscriptions:Record<string,any>={},calls:string[]=[];
 const payloads:any[]=[],orders:Record<string,any>={};let n=0,failOrders=false;
 const mock=async(url:any,options:any)=>{const target=new URL(String(url)),path=target.pathname.replace('/v1/',''),body=options.body?JSON.parse(options.body):null;calls.push((body?'POST ':'GET ')+path);if(body)payloads.push({path,body});
  if(path==='orders'&&body){if(failOrders)throw new Error('Synthetic timeout');const id='order_Synthetic'+(++n);orders[id]={id,currency:body.currency,amount:body.amount,status:'created',amount_paid:0,attempts:0};return Response.json(orders[id]);}
  if(path==='plans'&&body)return Response.json({id:'plan_Synthetic'+(++n)});
  if(path==='subscriptions'&&body){const id='sub_Synthetic'+(++n);subscriptions[id]={id,status:'created',plan_id:body.plan_id};return Response.json(subscriptions[id]);}
  if(path.startsWith('payments/'))return Response.json(payments[path.split('/')[1]]??{error:{description:'Synthetic payment missing'}},{status:payments[path.split('/')[1]]?200:404});
  if(path.startsWith('invoices/'))return Response.json(invoices[path.split('/')[1]]??{}, {status:invoices[path.split('/')[1]]?200:404});
  if(path.startsWith('subscriptions/')){const id=path.split('/')[1];if(body&&path.endsWith('/cancel'))subscriptions[id].status='cancelled';return Response.json(subscriptions[id]??{});}
  if(path.startsWith('orders/')&&!path.endsWith('/payments')){const order=orders[path.split('/')[1]];if(!order)return Response.json({}, {status:404});const attempts=Object.values(payments).filter((p:any)=>p.order_id===order.id),paid=attempts.filter((p:any)=>p.status==='captured').reduce((n:number,p:any)=>n+p.amount,0);return Response.json({...order,attempts:attempts.length,amount_paid:paid,status:paid?'paid':attempts.length?'attempted':'created'});}
  if(path.endsWith('/payments'))return Response.json({items:Object.values(payments).filter(p=>p.order_id===path.split('/')[1])});
  if(path==='invoices')return Response.json({items:Object.values(invoices).filter(i=>i.subscription_id===target.searchParams.get('subscription_id'))});
  throw new Error('Unexpected synthetic request '+path);
 };
 const gateway=new SubscriptionGateway(db,mock as typeof fetch),root:any={user:{id:randomUUID(),role:roleDefinitions.find(r=>r.code==='SUPER_ADMIN')!},session:{},ip:'127.0.0.1'};
 async function connect(mode:'TEST'|'LIVE'='LIVE'){const current=await gateway.settings(root,'GET',null,{mode});const saved=await gateway.settings(root,'PUT',{mode,enabled:true,autoPayEnabled:false,keyId:mode==='LIVE'?'rzp_live_Synthetic':'rzp_test_Synthetic',keySecret:secret,webhookSecret,expectedRevision:current.revision});const revision=new URL(saved.webhookUrl!).pathname.split('/').at(-1)!,probe=Buffer.from(JSON.stringify({event:'synthetic.probe',payload:{}}));await gateway.webhook(revision,probe,createHmac('sha256',webhookSecret).update(probe).digest('hex'),randomUUID());return saved;}
 async function company(){const tenant=await db.tenant.create({data:{code:'GATEWAY-'+randomUUID(),name:'Synthetic subscription company',status:'TRIAL',plan:'STARTER',employeeLimit:25}});return {tenant,ctx:{tenantId:tenant.id,user:{id:randomUUID(),name:'Synthetic owner',email:'owner@example.test',role:roleDefinitions.find(r=>r.code==='COMPANY_OWNER')!},session:{},ip:'127.0.0.1'} as any};}
 const input=(kind='ONETIME',cycle='MONTHLY')=>({plan:'GROWTH',cycle,kind,requestKey:randomUUID()});
 async function legacyAuthorization(a:any){const config=await gateway.config(),providerRef='sub_Legacy'+(++n);subscriptions[providerRef]={id:providerRef,status:'created'};return db.billingCheckout.create({data:{tenantId:a.tenant.id,requestKey:randomUUID(),gatewayRevision:config.revisions.LIVE,mode:'LIVE',kind:'AUTOPAY',cycle:'MONTHLY',planName:'GROWTH',amount:100300,subtotal:85000,tax:15300,state:'READY',providerRef,snapshot:{employeeLimit:100,deviceLimit:5,gstPercent:18}}});}
 const captured=(id:string,order:string,amount:number)=>({id,order_id:order,amount,currency:'INR',status:'captured',captured:true,amount_refunded:0,created_at:Math.floor(Date.now()/1000)});
 const signature=(s:string)=>createHmac('sha256',secret).update(s).digest('hex');
 try{
  await db.plan.create({data:{name:'GROWTH',monthlyPrice:100000,monthlyDiscountPercent:15,yearlyPrice:1000000,yearlyDiscountPercent:20,employeeLimit:100,deviceLimit:5,features:['Core HR','Payroll']}});
  await connect();
  await t.test('hosted payment preserves orders and tenant-scoped verified receipts',async()=>{
   const a=await company(),b=await company(),before=await gateway.settings(root,'GET',null,{mode:'LIVE'});
   assert.equal(before.checkoutExperience,'STANDARD');
   const request=input(),quote=await gateway.checkout(a.ctx,request,true);
   await gateway.settings(root,'PUT',{mode:'LIVE',enabled:true,autoPayEnabled:false,keyId:before.keyId,checkoutExperience:'CUSTOM',expectedRevision:before.revision});
   assert.equal((await gateway.settings(root,'GET',null,{mode:'LIVE'})).checkoutExperience,'STANDARD');
   assert.equal((await gateway.settings(root,'GET',null,{mode:'TEST'})).checkoutExperience,'STANDARD');
   const historical=await db.billingCheckout.findUniqueOrThrow({where:{id:quote.id}});await db.billingCheckout.update({where:{id:quote.id},data:{snapshot:{...(historical.snapshot as any),checkoutExperience:'CUSTOM'}}});
   const order=await gateway.checkout(a.ctx,request);assert.equal(order.checkoutExperience,'STANDARD','Existing orders use hosted payment without changing the amount');assert.equal(order.amount,quote.amount);
   const pending=await gateway.checkoutDetails(a.ctx,order.id);assert.equal(pending.verified,false);assert.equal(pending.receipt,null);assert.equal(pending.customer.logo,null);
   await assert.rejects(()=>gateway.checkoutDetails(b.ctx,order.id),/not found/i);
   assert.ok(!JSON.stringify(pending).includes(secret));assert.ok(!JSON.stringify(pending).includes(webhookSecret));
   await db.billingCheckout.update({where:{id:order.id},data:{state:'PAID'}});
   const forged=await gateway.checkoutDetails(a.ctx,order.id);assert.equal(forged.verified,false);assert.equal(forged.state,'PENDING');
   await db.billingCheckout.update({where:{id:order.id},data:{state:'READY'}});
   payments.pay_BrandedReceipt=captured('pay_BrandedReceipt',order.providerRef,order.amount);
   await gateway.verify(a.ctx,{checkoutId:order.id,paymentId:'pay_BrandedReceipt',signature:signature(order.providerRef+'|pay_BrandedReceipt')});
   const paid=await gateway.checkoutDetails(a.ctx,order.id);assert.equal(paid.verified,true);assert.equal(paid.receipt?.paymentId,'pay_BrandedReceipt');assert.equal(paid.receipt?.invoice?.status,'PAID');assert.equal(paid.receipt?.amount,order.amount);
   const c=await company(),custom=await gateway.checkout(c.ctx,input());assert.equal(custom.checkoutExperience,'STANDARD');
   const saved=await gateway.settings(root,'GET',null,{mode:'LIVE'});await gateway.settings(root,'PUT',{mode:'LIVE',enabled:true,autoPayEnabled:false,keyId:saved.keyId,checkoutExperience:'STANDARD',expectedRevision:saved.revision});
   assert.equal((await gateway.checkoutDetails(c.ctx,custom.id)).checkoutExperience,'STANDARD');
  });
  await t.test('checkout fills company and profile details and keeps saved billing overrides',async()=>{
   const a=await company();
   a.ctx.user.registeredMobile='+919876543210';
   const order=await gateway.checkout(a.ctx,input());
   const profile={contactPerson:'Billing team',phone:' ',billingEmail:' ',email:'accounts@example.test',address:'12 Market Street',city:'Delhi',postalCode:'110003',country:'India',billingContact:{name:'',phone:'',email:''}};
   await db.tenant.update({where:{id:a.tenant.id},data:{profile}});
   const defaults=(await gateway.checkoutDetails(a.ctx,order.id)).customer.billingContact;
   assert.deepEqual(defaults,{name:'Billing team',phone:'+919876543210',email:'accounts@example.test',address:'12 Market Street, Delhi, 110003, India'});
   const manual={...defaults,name:'Manual billing contact',phone:'+919999999999',email:'manual@example.test'};
   await gateway.saveCustomerDetails(a.ctx,manual);
   assert.deepEqual((await gateway.checkoutDetails(a.ctx,order.id)).customer.billingContact,manual);
   const india=await gateway.checkoutDetails(a.ctx,order.id);
   assert.equal(india.market.billingCountry,'IN');assert.ok(india.market.methods.includes('upi'));
   await assert.rejects(()=>gateway.saveCustomerDetails(a.ctx,{...manual,countryCode:'ZZ'}),/billing country/i);
   const beforeSave=calls.length;
   await gateway.saveCustomerDetails(a.ctx,{...manual,countryCode:'GB'});
   const abroad=await gateway.checkoutDetails(a.ctx,order.id);
   assert.equal(abroad.currency,'INR');assert.equal(abroad.amount,order.amount);
   assert.deepEqual(abroad.market,{currency:'INR',billingCountry:'GB',methods:['card']});
   assert.equal(calls.length,beforeSave,'Changing contact country never creates a new provider order');
   assert.equal((await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}})).currency,'INR');

  });
  await t.test('company currency is valid and cannot relabel existing payroll or invoices',async()=>{
   const a=await company(),data=new DataService(db);
   const workspace={name:a.tenant.name,timezone:'Asia/Kolkata',profile:{}};
   await assert.rejects(()=>data.company(a.ctx,{...workspace,currency:'JPY'}),/check the highlighted|currency/i);
   await data.company(a.ctx,{...workspace,currency:'USD'});
   await db.payrollRun.create({data:{tenantId:a.tenant.id,month:'2024-02',status:'LOCKED',totalNet:123456}});
   await assert.rejects(()=>data.company(a.ctx,{...workspace,currency:'GBP'}),/check the highlighted|currency/i);
   assert.equal((await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}})).currency,'USD');
   const b=await company();
   await db.invoice.create({data:{tenantId:b.tenant.id,number:'SYNTHETIC-'+randomUUID(),amount:200,total:200,dueDate:new Date()}});
   await assert.rejects(()=>data.company(b.ctx,{...workspace,currency:'EUR'}),/check the highlighted|currency/i);
   assert.equal((await db.tenant.findUniqueOrThrow({where:{id:b.tenant.id}})).currency,'INR');
  });
  await t.test('custom quote requests reach sales without changing access, stay tenant-scoped and deduplicate retries',async()=>{
   const a=await company(),b=await company(),body={contactName:'Synthetic Buyer',email:'buyer@example.test',phone:'',employees:240,requirements:'Payroll and attendance integrations for several branches',cycle:'YEARLY'};
   const [first,retry]=await Promise.all([gateway.contactSales(a.ctx,body),gateway.contactSales(a.ctx,body)]);
   assert.equal(first.reference,retry.reference);const lead=await db.lead.findUniqueOrThrow({where:{id:first.reference}});assert.equal(lead.company,a.tenant.name);assert.match(lead.notes,/Employees: 240/);assert.match(lead.notes,/YEARLY/);assert.equal(lead.stage,'LEAD');
   const other=await gateway.contactSales(b.ctx,body);assert.notEqual(first.reference,other.reference);
   assert.equal((await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}})).plan,'STARTER');assert.equal(await db.invoice.count({where:{tenantId:a.tenant.id}}),0);
   await assert.rejects(()=>gateway.contactSales({...a.ctx,user:{...a.ctx.user,role:roleDefinitions.find(r=>r.code==='EMPLOYEE')!}},body),/permission|allowed|access/i);
   await assert.rejects(()=>gateway.contactSales(a.ctx,{...body,employees:0}));
  });
  await t.test('quotes retain zero GST, support inclusive GST and clamp calendar month ends',()=>{assert.deepEqual(billingQuote(10000,0),{subtotal:10000,tax:0,amount:10000});assert.deepEqual(billingQuote(11800,18,true),{subtotal:10000,tax:1800,amount:11800});assert.equal(addBillingMonths(new Date('2027-01-31T10:00:00Z'),1).toISOString(),'2027-02-28T10:00:00.000Z');assert.throws(()=>billingQuote(-10,18));});
  await t.test('settings are platform-only, optimistic, encrypted and write-only',async()=>{const a=await company();await assert.rejects(()=>gateway.settings(a.ctx,'GET',null),/Platform|platform|Super/i);const view=await gateway.settings(root,'GET',null);assert.equal(view.hasCredentials,true);assert.ok(!JSON.stringify(view).includes(secret));await assert.rejects(()=>gateway.settings(root,'PUT',{mode:'TEST',enabled:true,autoPayEnabled:true,keyId:'rzp_test_Synthetic',keySecret:secret,webhookSecret,expectedRevision:view.revision}),/send a test event/);assert.equal((await gateway.settings(root,'GET',null,{mode:'TEST'})).hasCredentials,false);const stored=await db.platformSetting.findMany({where:{key:{startsWith:'billing-gateway-version:'}}});assert.ok(!JSON.stringify(stored).includes(secret));await assert.rejects(()=>gateway.settings(root,'PUT',{mode:'LIVE',enabled:true,autoPayEnabled:false,keyId:'rzp_live_Synthetic',expectedRevision:null}),/another window/);});
  await t.test('checkout never activates a plan; callbacks reject wrong signatures and foreign tenants',async()=>{const a=await company(),other=await company(),request=input(),order=await gateway.checkout(a.ctx,request);assert.equal((await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}})).plan,'STARTER');assert.equal(await db.invoice.count({where:{tenantId:a.tenant.id}}),0);const repeat=await gateway.checkout(a.ctx,request);assert.equal(repeat.providerRef,order.providerRef);payments.pay_A=captured('pay_A',order.providerRef,order.amount);await assert.rejects(()=>gateway.verify(a.ctx,{checkoutId:order.id,paymentId:'pay_A',signature:'0'.repeat(64)}),/signature/);await assert.rejects(()=>gateway.verify(other.ctx,{checkoutId:order.id,paymentId:'pay_A',signature:signature(order.providerRef+'|pay_A')}),/not found/);});
  await t.test('captured live payment creates one invoice, one receipt and one paid term across repeated callbacks',async()=>{const a=await company(),order=await gateway.checkout(a.ctx,input());payments.pay_B=captured('pay_B',order.providerRef,order.amount);const body={checkoutId:order.id,paymentId:'pay_B',signature:signature(order.providerRef+'|pay_B')};const paid=await gateway.verify(a.ctx,body);assert.equal(paid.status,'PAID');const companyAfter=await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}});assert.equal(companyAfter.plan,'GROWTH');assert.equal(companyAfter.employeeLimit,100);assert.equal(companyAfter.status,'ACTIVE');const expiry=companyAfter.expiresAt?.toISOString();await Promise.all([gateway.verify(a.ctx,body),gateway.verify(a.ctx,body)]);assert.equal(await db.invoice.count({where:{tenantId:a.tenant.id}}),1);assert.equal(await db.payment.count({where:{tenantId:a.tenant.id}}),1);assert.equal((await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}})).expiresAt?.toISOString(),expiry);});
  await t.test('live receipts are queued once and invoice PDFs remain company-scoped',async()=>{
   const a=await company(),b=await company();const role=roleDefinitions.find(r=>r.code==='COMPANY_OWNER')!;
   const savedRole=await db.role.upsert({where:{code:role.code},create:role,update:{}});
   await db.user.create({data:{tenantId:a.tenant.id,email:'receipt-owner@example.test',name:'Synthetic receipt owner',passwordHash:'unused-synthetic-hash',roleId:savedRole.id}});
   const order=await gateway.checkout(a.ctx,input());payments.pay_Receipt=captured('pay_Receipt',order.providerRef,order.amount);
   const body={checkoutId:order.id,paymentId:'pay_Receipt',signature:signature(order.providerRef+'|pay_Receipt')};await gateway.verify(a.ctx,body);await gateway.verify(a.ctx,body);
   const invoice=await db.invoice.findFirstOrThrow({where:{tenantId:a.tenant.id}}),outbox=await db.outbox.findMany({where:{tenantId:a.tenant.id,kind:'EMAIL'}});assert.equal(outbox.length,1);assert.equal((outbox[0].payload as any).type,'SUBSCRIPTION_RECEIPT');assert.equal((outbox[0].payload as any).to,'receipt-owner@example.test');
   const pdf=await subscriptionInvoice(db,a.ctx,invoice.id);assert.ok(pdf.bytes.toString().startsWith('%PDF-'));assert.ok(pdf.filename.endsWith('.pdf'));assert.match(pdf.bytes.toString('ascii'),/TCW HR Software - Growth plan/);assert.match(pdf.bytes.toString('ascii'),/Plan starts .*Plan ends/);assert.match(pdf.bytes.toString('ascii'),/Synthetic receipt owner/);assert.match(pdf.bytes.toString('ascii'),/\/Subtype \/Image/);await assert.rejects(()=>subscriptionInvoice(db,b.ctx,invoice.id),/not found/i);
   const before=await db.platformSetting.findUniqueOrThrow({where:{key:'subscription-invoice:'+invoice.id}});await db.tenant.update({where:{id:a.tenant.id},data:{name:'Renamed after payment'}});assert.equal((before.value as any).buyerName,a.tenant.name);
   const summary=await gateway.summary(a.ctx);assert.equal(summary.currentSubscription.plan,'GROWTH');assert.equal(summary.currentSubscription.cycle,'MONTHLY');assert.equal(summary.currentSubscription.isTrial,false);
  });
  await t.test('wrong order, insufficient captured amount and authorization-only payments cannot unlock access',async()=>{const a=await company(),order=await gateway.checkout(a.ctx,input());payments.pay_C=captured('pay_C','order_Foreign',order.amount);const body={checkoutId:order.id,paymentId:'pay_C',signature:signature(order.providerRef+'|pay_C')};await assert.rejects(()=>gateway.verify(a.ctx,body),/another order/);payments.pay_C.order_id=order.providerRef;payments.pay_C.amount=order.amount-1;await assert.rejects(()=>gateway.verify(a.ctx,body),/amount/);payments.pay_C.status='authorized';payments.pay_C.captured=false;assert.equal((await gateway.verify(a.ctx,body)).status,'PENDING');assert.equal(await db.payment.count({where:{tenantId:a.tenant.id}}),0);});
  await t.test('test payments are ledgered without activating, invoicing or renewing a live company',async()=>{await connect('TEST');const a=await company(),order=await gateway.checkout(a.ctx,input());payments.pay_Test=captured('pay_Test',order.providerRef,order.amount);const result=await gateway.verify(a.ctx,{checkoutId:order.id,paymentId:'pay_Test',signature:signature(order.providerRef+'|pay_Test')});assert.equal(result.status,'TEST_PAID');const receipt=await gateway.checkoutDetails(a.ctx,order.id);assert.equal(receipt.verified,true);assert.equal(receipt.receipt?.invoice,null);assert.equal(receipt.state,'TEST_PAID');assert.equal((await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}})).plan,'STARTER');assert.equal(await db.invoice.count({where:{tenantId:a.tenant.id}}),0);assert.equal(await db.payment.count({where:{tenantId:a.tenant.id}}),0);await connect('LIVE');});
  await t.test('AutoPay authorization grants no access; only its verified paid billing period activates',async()=>{const a=await company(),checkout=await legacyAuthorization(a);payments.pay_Auth={...captured('pay_Auth','order_Auth',100),invoice_id:null};const body={checkoutId:checkout.id,paymentId:'pay_Auth',signature:signature('pay_Auth|'+checkout.providerRef)};assert.equal((await gateway.verify(a.ctx,body)).status,'PENDING');subscriptions[checkout.providerRef!].status='authenticated';assert.equal((await gateway.verify(a.ctx,body)).status,'MANDATE_AUTHORIZED');assert.equal((await gateway.checkoutDetails(a.ctx,checkout.id)).mandateStatus,'authenticated');assert.equal((await gateway.reconcile(a.ctx,{checkoutId:checkout.id})).status,'MANDATE_AUTHORIZED');assert.equal((await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}})).plan,'STARTER');await assert.rejects(()=>gateway.checkout(a.ctx,input()),/mandate already exists/);const start=Math.floor(Date.now()/1000),end=start+30*86400;invoices.inv_Recurring={id:'inv_Recurring',subscription_id:checkout.providerRef,payment_id:'pay_Recurring',amount_paid:checkout.amount,currency:'INR',status:'paid',billing_start:start,billing_end:end};payments.pay_Recurring={...captured('pay_Recurring','order_Recurring',checkout.amount),invoice_id:'inv_Recurring'};subscriptions[checkout.providerRef!].status='active';await gateway.verify(a.ctx,{checkoutId:checkout.id,paymentId:'pay_Recurring',signature:signature('pay_Recurring|'+checkout.providerRef)});assert.equal((await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}})).expiresAt?.getTime(),end*1000);const expiry=(await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}})).expiresAt?.getTime();await gateway.cancel(a.ctx,{checkoutId:checkout.id});assert.equal((await db.billingCheckout.findUniqueOrThrow({where:{id:checkout.id}})).mandateStatus,'cancelled');assert.equal((await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}})).expiresAt?.getTime(),expiry);});
  await t.test('company deletion cannot orphan a recurring mandate',async()=>{const a=await company();await legacyAuthorization(a);await assert.rejects(()=>new DataService(db).platformResource(root,'companies','DELETE',a.tenant.id),/Cancel and reconcile/);assert.ok(await db.tenant.findUnique({where:{id:a.tenant.id}}));});
  await t.test('timeout is uncertain and retrying the same request does not create a second remote order',async()=>{const a=await company(),request=input();failOrders=true;const before=calls.filter(c=>c==='POST orders').length;await assert.rejects(()=>gateway.checkout(a.ctx,request),/did not confirm/);failOrders=false;await assert.rejects(()=>gateway.checkout(a.ctx,request),/awaiting confirmation/);assert.equal(calls.filter(c=>c==='POST orders').length,before+1);});
  await t.test('unpublished yearly prices and plans below current usage are blocked before creating an order',async()=>{const a=await company();await db.plan.update({where:{name:'GROWTH'},data:{yearlyPrice:null}});await assert.rejects(()=>gateway.checkout(a.ctx,input('ONETIME','YEARLY')),/no published price/);await db.plan.update({where:{name:'GROWTH'},data:{yearlyPrice:1000000,employeeLimit:1}});await db.employee.createMany({data:[0,1].map(i=>({tenantId:a.tenant.id,employeeCode:'SYN-'+i,firstName:'Synthetic',lastName:'Employee',email:i+'@example.test',joiningDate:new Date('2020-01-01')}))});await assert.rejects(()=>gateway.checkout(a.ctx,input()),/below your current/);await db.plan.update({where:{name:'GROWTH'},data:{employeeLimit:100}});});
  await t.test('discounts are real catalog reductions and plan downgrades fail before remote calls',async()=>{
   const a=await company();const preview=await gateway.checkout(a.ctx,input(),true);assert.equal(preview.quote.discountPercent,15);assert.equal(preview.quote.listPrice,100000);assert.equal(preview.quote.discountedPrice,85000);assert.equal(preview.amount,100300);assert.equal(preview.state,'QUOTED');
   const annual=await gateway.checkout(a.ctx,input('ONETIME','YEARLY'),true);assert.equal(annual.quote.discountPercent,20);assert.equal(annual.quote.discountedPrice,800000);
   await db.tenant.update({where:{id:a.tenant.id},data:{plan:'ENTERPRISE'}});const before=calls.length;await assert.rejects(()=>gateway.checkout(a.ctx,input()),/downgrades/);assert.equal(calls.length,before);
  });
  async function paidStarter(){const a=await company(),now=Date.now(),start=new Date(now-15*86400000),end=new Date(now+15*86400000);await db.tenant.update({where:{id:a.tenant.id},data:{status:'ACTIVE',expiresAt:end}});const invoice=await db.invoice.create({data:{tenantId:a.tenant.id,number:'OLD-'+randomUUID(),amount:100000,tax:18000,total:118000,paidAmount:118000,status:'PAID',dueDate:start}});await db.platformSetting.create({data:{key:'subscription-invoice:'+invoice.id,value:{plan:'STARTER',cycle:'MONTHLY',periodStart:start.toISOString(),periodEnd:end.toISOString()}}});return a;}
  await t.test('unpaid upgrade recovery preserves paid access, credit and late-payment safety',async()=>{
   const a=await paidStarter(),b=await company(),before=await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}}),order=await gateway.checkout(a.ctx,input());
   const summary=await gateway.summary(a.ctx);assert.equal(summary.pendingCheckouts.length,1);assert.equal(summary.pendingCheckouts[0].id,order.id);
   await assert.rejects(()=>gateway.replaceUnpaid(b.ctx,{checkoutId:order.id,confirm:true}),/not found/i);
   await assert.rejects(()=>gateway.replaceUnpaid(a.ctx,{checkoutId:order.id,confirm:false}));
   const stale=await db.billingCheckout.findUniqueOrThrow({where:{id:order.id}}),result=await gateway.replaceUnpaid(a.ctx,{checkoutId:order.id,confirm:true});assert.equal(result.status,'ABANDONED');assert.equal((await gateway.summary(a.ctx)).pendingCheckouts.length,0);
   const unchanged=await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}});assert.equal(unchanged.plan,before.plan);assert.equal(unchanged.expiresAt?.toISOString(),before.expiresAt?.toISOString());
   const replacement=await gateway.checkout(a.ctx,input());assert.ok(replacement.quote.credit>58000);assert.equal(replacement.amount,replacement.renewalAmount-replacement.quote.credit);
   payments.pay_LateReplaced=captured('pay_LateReplaced',order.providerRef,order.amount);
   await gateway.acceptPayment(stale,'pay_LateReplaced',await gateway.version(stale.gatewayRevision));
   const late=await gateway.checkoutDetails(a.ctx,order.id);assert.equal(late.verified,true);assert.equal(late.reviewRequired,true);assert.equal((await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}})).plan,'STARTER');
   payments.pay_Replacement=captured('pay_Replacement',replacement.providerRef,replacement.amount);await gateway.verify(a.ctx,{checkoutId:replacement.id,paymentId:'pay_Replacement',signature:signature(replacement.providerRef+'|pay_Replacement')});
   assert.equal((await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}})).plan,'GROWTH');assert.equal((await gateway.checkoutDetails(a.ctx,replacement.id)).reviewRequired,false);
  });
  await t.test('retry reuses a valid unpaid upgrade and replaces an expired unpaid quote without changing the active plan',async()=>{
   const a=await paidStarter(),before=await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}}),order=await gateway.checkout(a.ctx,input()),callsBefore=calls.filter(c=>c==='POST orders').length;
   const retry=await gateway.checkout(a.ctx,input());assert.equal(retry.id,order.id);assert.equal(calls.filter(c=>c==='POST orders').length,callsBefore);
   payments.pay_RetryFailed={...captured('pay_RetryFailed',order.providerRef,order.amount),status:'failed',captured:false};assert.equal((await gateway.checkout(a.ctx,input())).id,order.id);
   const old=await db.billingCheckout.findUniqueOrThrow({where:{id:order.id}});await db.billingCheckout.update({where:{id:order.id},data:{snapshot:{...(old.snapshot as any),quote:{...order.quote,validUntil:new Date(Date.now()-1000).toISOString()}}}});
   payments.pay_RetryFailed.status='authorized';await assert.rejects(()=>gateway.checkout(a.ctx,input()),/still processing/);assert.equal(calls.filter(c=>c==='POST orders').length,callsBefore);payments.pay_RetryFailed.status='failed';
   const renewed=await gateway.checkout(a.ctx,input());assert.notEqual(renewed.id,order.id);assert.equal((await db.billingCheckout.findUniqueOrThrow({where:{id:order.id}})).state,'ABANDONED');assert.ok(renewed.quote.credit>58000);assert.equal(renewed.amount,renewed.renewalAmount-renewed.quote.credit);
   const unchanged=await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}});assert.equal(unchanged.plan,before.plan);assert.equal(unchanged.expiresAt?.toISOString(),before.expiresAt?.toISOString());
   payments.pay_RetryCaptured=captured('pay_RetryCaptured',renewed.providerRef,renewed.amount);await assert.rejects(()=>gateway.checkout(a.ctx,input()),/earlier payment is verified/);assert.equal((await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}})).plan,'GROWTH');
  });
  await t.test('a closed historical mandate cannot leave an invisible pending-upgrade blocker',async()=>{
   const a=await paidStarter(),old=await legacyAuthorization(a);subscriptions[old.providerRef!].status='cancelled';await db.billingCheckout.update({where:{id:old.id},data:{mandateStatus:'cancelled',snapshot:{...(old.snapshot as any),quote:{upgrade:true}}}});assert.equal((await gateway.summary(a.ctx)).pendingCheckouts.length,0);const order=await gateway.checkout(a.ctx,input());assert.equal(order.state,'READY');assert.equal(order.kind,'ONETIME');
  });
  await t.test('received and processing payments cannot be discarded to start another upgrade',async()=>{
   const a=await paidStarter(),order=await gateway.checkout(a.ctx,input());payments.pay_Processing={...captured('pay_Processing',order.providerRef,order.amount),status:'authorized',captured:false};
   await assert.rejects(()=>gateway.replaceUnpaid(a.ctx,{checkoutId:order.id,confirm:true}),/still processing/);assert.equal((await db.billingCheckout.findUniqueOrThrow({where:{id:order.id}})).state,'READY');
   payments.pay_Processing=captured('pay_Processing',order.providerRef,order.amount);payments.pay_FailedAfterCaptured={...captured('pay_FailedAfterCaptured',order.providerRef,order.amount),status:'failed',captured:false};const result=await gateway.replaceUnpaid(a.ctx,{checkoutId:order.id,confirm:true});assert.equal(result.status,'PAID');assert.equal((await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}})).plan,'GROWTH');
   assert.equal((await db.billingCheckout.findUniqueOrThrow({where:{id:order.id}})).state,'PAID');assert.equal((await gateway.summary(a.ctx)).pendingCheckouts.length,0);
   const b=await paidStarter(),failed=await gateway.checkout(b.ctx,input());payments.pay_FailedOnly={...captured('pay_FailedOnly',failed.providerRef,failed.amount),status:'failed',captured:false};assert.equal((await gateway.replaceUnpaid(b.ctx,{checkoutId:failed.id,confirm:true})).status,'ABANDONED');
   const c=await paidStarter(),expired=await gateway.checkout(c.ctx,input()),stored=await db.billingCheckout.findUniqueOrThrow({where:{id:expired.id}});await db.billingCheckout.update({where:{id:expired.id},data:{snapshot:{...(stored.snapshot as any),quote:{...expired.quote,validUntil:new Date(Date.now()-1000).toISOString()}}}});assert.equal((await gateway.summary(c.ctx)).pendingCheckouts[0].canResume,false);assert.equal((await gateway.replaceUnpaid(c.ctx,{checkoutId:expired.id,confirm:true})).status,'ABANDONED');

  });
  await t.test('preview makes no provider charge and locks verified unused-time credit for immediate upgrade',async()=>{
   const a=await paidStarter(),request=input(),before=calls.length,quote=await gateway.checkout(a.ctx,request,true);assert.equal(calls.length,before);assert.equal(quote.quote.upgrade,true);assert.ok(quote.quote.credit>=58990&&quote.quote.credit<=59000);assert.equal(quote.amount,quote.renewalAmount-quote.quote.credit);const order=await gateway.checkout(a.ctx,request);assert.equal(order.amount,quote.amount);assert.equal(payloads.at(-1).body.amount,quote.amount);
   payments.pay_Credit=captured('pay_Credit',order.providerRef,order.amount);const body={checkoutId:order.id,paymentId:'pay_Credit',signature:signature(order.providerRef+'|pay_Credit')};await gateway.verify(a.ctx,body);const current=await db.tenant.findUniqueOrThrow({where:{id:a.tenant.id}});assert.equal(current.plan,'GROWTH');assert.equal(current.expiresAt?.toISOString(),quote.quote.serviceEnd);await gateway.verify(a.ctx,body);assert.equal(await db.billingCharge.count({where:{tenantId:a.tenant.id}}),1);const receipt=await db.platformSetting.findFirstOrThrow({where:{key:{startsWith:'subscription-invoice:'},value:{path:['plan'],equals:'GROWTH'}}});
   const ownInvoice=await db.invoice.findFirstOrThrow({where:{tenantId:a.tenant.id,number:'TCW-pay_Credit'}});const own=await db.platformSetting.findUniqueOrThrow({where:{key:'subscription-invoice:'+ownInvoice.id}});assert.equal((own.value as any).serviceSubtotal,85000);assert.equal((own.value as any).appliedCredit,quote.quote.credit);
   await db.plan.upsert({where:{name:'ENTERPRISE'},create:{name:'ENTERPRISE',monthlyPrice:350000,yearlyPrice:4200000,employeeLimit:1000,deviceLimit:25,features:['All modules']},update:{}});const second=await gateway.checkout(a.ctx,{...input(),plan:'ENTERPRISE'},true);assert.ok(second.quote.credit>100290,'A second upgrade retains the full transferred service value, not just the last cash payment.');
  });
  await t.test('historical verified charges support credit and a consumed receipt cannot be reused',async()=>{
   const a=await paidStarter(),invoice=await db.invoice.findFirstOrThrow({where:{tenantId:a.tenant.id}}),saved=await db.platformSetting.findUniqueOrThrow({where:{key:'subscription-invoice:'+invoice.id}}),period=saved.value as any;await db.platformSetting.delete({where:{key:saved.key}});const previous=await db.billingCheckout.create({data:{tenantId:a.tenant.id,requestKey:randomUUID(),gatewayRevision:randomUUID(),mode:'LIVE',kind:'ONETIME',cycle:'MONTHLY',planName:'STARTER',amount:118000,subtotal:100000,tax:18000,snapshot:{},state:'PAID'}});await db.billingCharge.create({data:{tenantId:a.tenant.id,checkoutId:previous.id,providerPaymentId:'pay_Historical',invoiceId:invoice.id,amount:118000,mode:'LIVE',periodStart:new Date(period.periodStart),periodEnd:new Date(period.periodEnd)}});
   const request=input(),preview=await gateway.checkout(a.ctx,request,true);assert.ok(preview.quote.credit>58000);const order=await gateway.checkout(a.ctx,request);const resumed=await gateway.checkout(a.ctx,input());assert.equal(resumed.id,order.id);payments.pay_HistoryCredit=captured('pay_HistoryCredit',order.providerRef,order.amount);await gateway.verify(a.ctx,{checkoutId:order.id,paymentId:'pay_HistoryCredit',signature:signature(order.providerRef+'|pay_HistoryCredit')});await db.tenant.update({where:{id:a.tenant.id},data:{plan:'STARTER'}});const repeat=await gateway.checkout(a.ctx,input(),true);assert.equal(repeat.quote.credit,0);
  });
  await t.test('stale quotes and old checkout payments cannot undo a newer plan',async()=>{
   const a=await paidStarter(),request=input();await gateway.checkout(a.ctx,request,true);await db.tenant.update({where:{id:a.tenant.id},data:{plan:'ENTERPRISE'}});await assert.rejects(()=>gateway.checkout(a.ctx,request),/workspace changed/);
   const b=await company(),order=await gateway.checkout(b.ctx,input());await db.tenant.update({where:{id:b.tenant.id},data:{plan:'ENTERPRISE'}});payments.pay_Stale=captured('pay_Stale',order.providerRef,order.amount);const paid=await gateway.verify(b.ctx,{checkoutId:order.id,paymentId:'pay_Stale',signature:signature(order.providerRef+'|pay_Stale')});assert.match(paid.message??'',/kept unchanged/);assert.equal((await db.tenant.findUniqueOrThrow({where:{id:b.tenant.id}})).plan,'ENTERPRISE');assert.equal(await db.billingCharge.count({where:{tenantId:b.tenant.id}}),1);
  });
  await t.test('AutoPay requires customer consent, an enabled gateway and a verified webhook',async()=>{
   const a=await company(),before=calls.length;await assert.rejects(()=>gateway.checkout(a.ctx,input('AUTOPAY')),/customer consent/);await assert.rejects(()=>gateway.checkout(a.ctx,{...input('AUTOPAY'),autopayConsent:true},true),/not been enabled/);assert.equal(calls.length,before);assert.equal((await gateway.summary(a.ctx)).gateway.autoPayEnabled,false);const settings=await gateway.settings(root,'GET',null,{mode:'LIVE'});assert.equal(settings.webhookVerified,true);
   await assert.rejects(()=>gateway.settings(root,'PUT',{mode:'LIVE',enabled:true,autoPayEnabled:true,keyId:'rzp_live_Synthetic',keySecret:'another-synthetic-key',expectedRevision:settings.revision}),/send a test event/);
   await gateway.settings(root,'PUT',{mode:'LIVE',enabled:true,autoPayEnabled:true,keyId:settings.keyId,expectedRevision:settings.revision});
   try{
    const current=await paidStarter();
    await db.tenant.update({where:{id:current.tenant.id},data:{plan:'GROWTH'}});
    const request={...input('AUTOPAY'),plan:'GROWTH',autopayConsent:true};
    await assert.rejects(()=>gateway.checkout(current.ctx,request,true),/current plan ends/);
    await assert.rejects(()=>gateway.checkout(current.ctx,request),/current plan ends/);
    const expiry=new Date(Date.now()-1000);
    await db.tenant.update({where:{id:current.tenant.id},data:{expiresAt:expiry,status:'EXPIRED'}});
    const quote=await gateway.checkout(current.ctx,request,true);
    assert.equal(quote.quote.dueToday,quote.quote.recurring.amount);
    const checkout=await gateway.checkout(current.ctx,request);
    assert.equal(checkout.mandateStatus,'created');
    assert.equal(payloads.at(-1).body.start_at,undefined);
    assert.equal((await db.tenant.findUniqueOrThrow({where:{id:current.tenant.id}})).expiresAt?.getTime(),+expiry);
    assert.equal((await gateway.settings(root,'GET',null,{mode:'TEST'})).autoPayEnabled,false);
   }finally{
    const enabled=await gateway.settings(root,'GET',null,{mode:'LIVE'});
    await gateway.settings(root,'PUT',{mode:'LIVE',enabled:true,autoPayEnabled:false,keyId:enabled.keyId,expectedRevision:enabled.revision});
   }
  });
  await t.test('renewal stays manual after expiry and immediate credited upgrades still work',async()=>{
   const a=await paidStarter();await db.tenant.update({where:{id:a.tenant.id},data:{plan:'GROWTH'}});const before=calls.length;await assert.rejects(()=>gateway.checkout(a.ctx,input(),true),/Renew with a one-time payment after it ends/);assert.equal(calls.length,before);await db.tenant.update({where:{id:a.tenant.id},data:{status:'EXPIRED',expiresAt:new Date(Date.now()-1000)}});const order=await gateway.checkout(a.ctx,input());assert.equal(order.kind,'ONETIME');assert.equal(payloads.at(-1).path,'orders');
  });
  await t.test('renewal issues one invoice at expiry, marks it overdue the next IST day, and settles the same invoice',async()=>{
   const a=await company(),expiry=new Date('2026-12-07T18:25:00.000Z');
   await db.tenant.update({where:{id:a.tenant.id},data:{plan:'GROWTH',status:'ACTIVE',expiresAt:expiry}});
   await syncRenewalInvoices(db,a.tenant.id,new Date(+expiry-1));
   assert.equal(await db.invoice.count({where:{tenantId:a.tenant.id}}),0);
   await Promise.all([syncRenewalInvoices(db,a.tenant.id,expiry),syncRenewalInvoices(db,a.tenant.id,expiry)]);
   const number=renewalInvoiceNumber(a.tenant.id,expiry);
   const issued=await db.invoice.findUniqueOrThrow({where:{number}});
   assert.equal(issued.status,'ISSUED');
   assert.equal(issued.paidAmount,0);
   await syncRenewalInvoices(db,a.tenant.id,new Date('2026-12-07T18:30:00.000Z'));
   assert.equal((await db.invoice.findUniqueOrThrow({where:{number}})).status,'OVERDUE');
   const order=await gateway.checkout(a.ctx,input());
   assert.equal(order.amount,issued.total);
   payments.pay_RenewBill=captured('pay_RenewBill',order.providerRef,order.amount);
   await gateway.verify(a.ctx,{checkoutId:order.id,paymentId:'pay_RenewBill',signature:signature(order.providerRef+'|pay_RenewBill')});
   const paid=await db.invoice.findUniqueOrThrow({where:{number}});
   assert.equal(paid.status,'PAID');
   assert.equal(paid.paidAmount,paid.total);
   assert.equal(await db.invoice.count({where:{tenantId:a.tenant.id}}),1);
   assert.equal((await db.billingCharge.findFirstOrThrow({where:{tenantId:a.tenant.id}})).invoiceId,issued.id);
  });
  await t.test('raw signed webhooks work without a browser origin; tampering and conflicting replay IDs are rejected',async()=>{const {app,api}=await createApp(db);api.billing=gateway;await app.listen(0,'127.0.0.1');const address=app.getHttpServer().address() as any;const config=await gateway.settings(root,'GET',null,{mode:'LIVE'}),revision=new URL(config.webhookUrl!).pathname.split('/').at(-1)!;const base='http://127.0.0.1:'+address.port+'/api/billing/razorpay/webhook/'+revision;const raw='{ "event": "synthetic.noop", "payload": {} }',sig=createHmac('sha256',webhookSecret).update(raw).digest('hex');try{const post=(body:string,signature:string)=>fetch(base,{method:'POST',headers:{'content-type':'application/json','x-razorpay-signature':signature,'x-razorpay-event-id':'synthetic-event'},body});assert.equal((await post(raw,sig)).status,200);assert.equal((await post(raw,sig)).status,200);assert.equal((await post(raw+' ',sig)).status,403);const changed=raw.replace('noop','other');assert.equal((await post(changed,createHmac('sha256',webhookSecret).update(changed).digest('hex'))).status,403);}finally{await app.close();}});
 }finally{await f.close();}
});
