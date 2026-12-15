import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {TrialLiveRegistrationStore} from '../../apps/api/src/trial-live-registration-store';
import {embeddedDatabase} from '../helpers/database';

test('durable live-shaped signup proof records once and rolls back on activation failure',async()=>{
 const old=process.env.CONFIG_ENCRYPTION_KEY;
 process.env.CONFIG_ENCRYPTION_KEY='isolated-placeholder-encryption-key-not-production';
 const {db,pg,close}=await embeddedDatabase();
 try{
  await pg.exec(await readFile('docs/staging/trial-signup-registration.sql','utf8'));
  const tenant=await db.tenant.create({data:{code:'TRIAL-DB-TEST',name:'Fixture workspace',status:'PENDING',profile:{sentinel:true}}});
  const terms={tenantId:tenant.id,ownerId:randomUUID(),requestKey:randomUUID(),gatewayRevision:randomUUID(),plan:'GROWTH',cycle:'MONTHLY',amountPaise:259600} as const;
  let fail=true,activated=0;
  const store=new TrialLiveRegistrationStore(db,async(tx,t,p,receipt)=>{
   assert.deepEqual(t,terms);
   assert.match(receipt,/^TRIAL-/);
   if(fail)throw new Error('activation failed');
   await tx.tenant.update({where:{id:t.tenantId},data:{status:'TRIAL',expiresAt:new Date(p.notBefore*1000),profile:{sentinel:true,reference:receipt,trialFee:0}}});
   activated++;
  });
  const reserve=(t:typeof terms)=>db.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM tenants WHERE id=${t.tenantId}::uuid FOR UPDATE`;
   return store.reserve(t,tx);
  });
  const original=await reserve(terms);assert.equal(original.state,'reserved');
  assert.notEqual(original.state,'conflict');
  if(original.state==='conflict')assert.fail('Missing reservation');
  assert.deepEqual(await reserve(terms),{state:'existing',id:original.id});
  assert.equal((await reserve({...terms,requestKey:randomUUID()})).state,'conflict');
  const now=Math.floor(Date.now()/1000),paidAt=now-4;
  const reg={mode:'LIVE',revision:terms.gatewayRevision,reference:'TCWTRIAL-123456',checkoutUrl:'https://rzp.io/i/FakeTrial',invoiceId:'inv_Trial000',orderId:'order_Trial000',
   customerId:'cust_Trial000',requestedAt:now-60,expiresAt:now+840,mandateExpiresAt:now+365*86400,recurringPaise:terms.amountPaise,cycle:'MONTHLY'} as const;
  assert.equal(await store.saveRegistration(terms,original.id,{...reg,recurringPaise:501}),false);
  assert.equal(await store.saveRegistration(terms,original.id,reg),true);
  assert.equal(await store.saveRegistration(terms,original.id,reg),false);
  assert.equal(await store.findByInvoice(randomUUID(),reg.invoiceId),null);
  const candidate=await store.findByInvoice(reg.revision,reg.invoiceId);assert(candidate);
  assert.equal(candidate.registration.checkoutUrl,'');
  const evidence={status:'VERIFIED',currency:'INR',authorizationPaise:200,paymentId:'pay_Trial000',tokenId:'token_Trial000',
   customerId:reg.customerId,authorizedAt:paidAt,notBefore:paidAt+259200} as const;
  assert.equal(await store.recordVerified(candidate,{...evidence,notBefore:paidAt+1}),'conflict');
  await assert.rejects(store.recordVerified(candidate,evidence),/activation failed/);
  assert.equal((await db.tenant.findUniqueOrThrow({where:{id:tenant.id}})).status,'PENDING');
  const state=async()=>(await db.$queryRaw<{state:string}[]>`SELECT state FROM trial_signup_registration`)[0].state;
  assert.equal(await state(),'READY');
  fail=false;
  assert.equal(await store.recordVerified(candidate,evidence),'recorded');
  assert.equal(await state(),'VERIFIED');
  assert.equal(await store.recordVerified(candidate,evidence),'already-recorded');
  assert.equal(await store.recordVerified(candidate,{...evidence,tokenId:'token_Other00'}),'conflict');
  assert.equal(activated,1);
  const company=await db.tenant.findUniqueOrThrow({where:{id:tenant.id}});
  assert.equal(company.expiresAt?.getTime(),evidence.notBefore*1000);
  assert(!JSON.stringify(company).includes(evidence.tokenId));
  assert.equal(await db.billingCheckout.count(),0);
  assert.equal(await db.billingCharge.count(),0);
 }finally{await close();if(old===undefined)delete process.env.CONFIG_ENCRYPTION_KEY;else process.env.CONFIG_ENCRYPTION_KEY=old;}
});
