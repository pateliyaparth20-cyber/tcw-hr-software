import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Request,Response} from 'express';
import {Api} from '../../apps/api/src/app';
import {TrialAutoPaySandbox,type SimulatedTrialAutoPayProvider} from '../../apps/api/src/trial-autopay-sandbox';
import {digest} from '../../packages/auth';
import {seed} from '../../prisma/seed';
import {embeddedDatabase} from '../helpers/database';

test('trial AutoPay simulation rejects real/unverified checkout and unlocks only for independent exact ₹2 UPI evidence',async()=>{
  const env={NODE_ENV:process.env.NODE_ENV,APP_ORIGINS:process.env.APP_ORIGINS,TRIAL_AUTOPAY_SANDBOX:process.env.TRIAL_AUTOPAY_SANDBOX};
  process.env.NODE_ENV='test';
  process.env.APP_ORIGINS='http://localhost:3000';
  process.env.TRIAL_AUTOPAY_SANDBOX='true';
  const {db,close}=await embeddedDatabase();
  try{
    await seed(db,{adminEmail:'platform@example.test',adminPassword:'SyntheticPlatform99!' });
    const role=await db.role.findUniqueOrThrow({where:{code:'HR_ADMIN'}});
    const founder=async(code:string)=>{
      const id=randomUUID(),userId=randomUUID(),csrf='sandbox-csrf-'+id,token='sandbox-cookie-'+id;
      const company=await db.tenant.create({data:{id,code,name:code,status:'TRIAL',plan:'STARTER',expiresAt:new Date(Date.now()+259200000),profile:{
        trialOnboarding:{state:'CHOOSE_PLAN'},trialOnboardingOwnerId:userId,trialDays:3,
      }}});
      await db.user.create({data:{id:userId,tenantId:id,roleId:role.id,email:code+'@example.test',name:'Synthetic Founder',passwordHash:'unused-test-hash'}});
      await db.session.create({data:{tenantId:id,userId,tokenHash:digest(token),csrf,expiresAt:new Date(Date.now()+86400000),ip:'192.0.2.3',userAgent:'test'}});
      return {company,call:(api:Api,path:string,body?:unknown)=>api.handle({path:'/api/'+path,method:body===undefined?'GET':'POST',body,query:{},ip:'192.0.2.3',
        headers:{origin:'http://localhost:3000','x-peopleos-portal':'TENANT','x-csrf-token':csrf},cookies:{tcw_hr_session_v2:token}} as unknown as Request,{} as Response)};
    };
    const tenant=await founder('SANDBOX-A'),unknown=await founder('SANDBOX-B'),legacy=await founder('NORMAL-C'),failed=await founder('SANDBOX-D');
    const api=new Api(db),selection={action:'SELECT_PLAN',plan:'STARTER',cycle:'MONTHLY'};
    const prescreen=await tenant.call(api,'subscription') as {trialAutoPayRequired?:boolean};
    assert.equal(prescreen.trialAutoPayRequired,true);
    await assert.rejects(unknown.call(api,'subscription/trial-onboarding',{action:'ACK_TRIAL_BILL'}),/before acknowledging/);
    // Starter's price is under the UPI cap before tax but over it afterward.
    const starter=await db.plan.findUniqueOrThrow({where:{name:'STARTER'}});
    await db.platformSetting.upsert({where:{key:'billing-payment'},create:{key:'billing-payment',value:{gstPercent:18}},update:{value:{gstPercent:18}}});
    await db.plan.update({where:{id:starter.id},data:{monthlyPrice:1_400_000}});
    await assert.rejects(tenant.call(api,'subscription/trial-onboarding',selection),/not eligible for UPI AutoPay at the tax-inclusive price/);
    assert.deepEqual((await tenant.call(api,'subscription') as {trialOnboarding:unknown}).trialOnboarding,{state:'CHOOSE_PLAN'});
    assert.equal(await db.auditLog.count({where:{tenantId:tenant.company.id,action:'TRIAL_ONBOARDING_PLAN_SELECTED'}}),0);
    await db.plan.update({where:{id:starter.id},data:{monthlyPrice:starter.monthlyPrice}});
    const picked=await tenant.call(api,'subscription/trial-onboarding',selection) as {trialOnboarding:{state:string;selectedPlan:string;cycle:string}};
    assert.deepEqual(picked.trialOnboarding,{state:'SETUP_AUTOPAY',selectedPlan:'STARTER',cycle:'MONTHLY'});
    const unavailable=await tenant.call(api,'subscription/trial-autopay') as {
      available:boolean;simulation:boolean;reason:string;trialOnboarding:unknown;liveReadiness:unknown;
    };
    assert.equal(unavailable.available,false);assert.equal(unavailable.simulation,true);assert.equal(unavailable.reason,'TEST_MODE_NOT_VERIFIED');
    assert.deepEqual(unavailable.trialOnboarding,picked.trialOnboarding);
    assert.deepEqual(unavailable.liveReadiness,{
      status:'BLOCKED',code:'RAZORPAY_TRIAL_CONTRACT_UNVERIFIED',requiredAuthorizationAmount:200,currency:'INR',
      minimumRecurringDelayHours:72,alternateCheckoutAllowed:false,
      blockers:['EXACT_UPI_AUTHORIZATION_TOTAL_UNVERIFIED','MERCHANT_UPI_CAPABILITY_UNVERIFIED',
        'PROVIDER_FIRST_RECURRING_CHARGE_WINDOW_UNVERIFIED','MANDATE_CANCELLATION_AND_NO_FURTHER_DEBITS_UNVERIFIED'],
    });
    const create={action:'CREATE',requestKey:randomUUID(),consent:true,expectedRecurringAmount:295882};
    await assert.rejects(tenant.call(api,'subscription/trial-autopay',create),/has not been verified/);
    await assert.rejects(tenant.call(api,'subscription/trial-onboarding',{action:'ENTER_WORKSPACE'}),/Verify the ₹2/);
    await assert.rejects(tenant.call(api,'subscription/gateway-checkout',{}),/Complete plan selection/);
    await assert.rejects(tenant.call(api,'subscription/gateway-verify',{}),/Complete plan selection/);
    await assert.rejects(tenant.call(api,'employees'),/Complete plan selection/);

    // A production process with the same env flag and injected test seam still
    // cannot start a charge or change the existing plan-only onboarding.
    process.env.NODE_ENV='production';
    assert.equal((await legacy.call(api,'subscription') as {trialAutoPayRequired?:boolean}).trialAutoPayRequired,undefined);
    const ordinary=await legacy.call(api,'subscription/trial-onboarding',selection) as {trialOnboarding:{state:string}};
    assert.equal(ordinary.trialOnboarding.state,'WELCOME');
    await assert.rejects(tenant.call(api,'subscription/trial-autopay',create),/has not been verified/);
    process.env.NODE_ENV='test';

    await db.platformSetting.upsert({where:{key:'billing-payment'},create:{key:'billing-payment',value:{gstPercent:18}},update:{value:{gstPercent:18}}});
    let time=Date.now();
    let creations=0,confirmations=0,reportedAmount=200;
    const authSignature='a'.repeat(64),providerPlanId='plan_SIMULATED01',subscriptionId='sub_SIMULATED01',paymentId='pay_SIMULATED01',invoiceId='inv_SIMULATED01';
    type Proof=Awaited<ReturnType<SimulatedTrialAutoPayProvider['verify']>>;
    let overrides:Partial<Proof>={};
    const provider:SimulatedTrialAutoPayProvider={
      mode:'SIMULATED_TEST',
      async create(input){creations++;return {...input,providerPlanId,subscriptionId,keyId:'rzp_test_SIMULATED001',totalAuthorizationAmount:reportedAmount};},
      async verify(input){confirmations++;return {
        mode:'SIMULATED_TEST',signatureVerified:input.callback.signature===authSignature,tenantId:input.tenantId,requestKey:input.requestKey,
        providerPlanId,subscriptionId,mandateStatus:'authenticated',firstChargeAt:input.firstChargeAt,paidCount:0,
        recurringAmount:input.recurringAmount,cycle:input.cycle,paymentId,paymentInvoiceId:invoiceId,subscriptionInvoiceId:invoiceId,
        invoicePaymentId:paymentId,invoiceSubscriptionId:subscriptionId,captured:true,method:'upi',currency:'INR',amount:200,amountRefunded:0,
        authorizedAt:Math.floor(time/1000),...overrides,
      };},
    };
    api.trialAutoPay=new TrialAutoPaySandbox(db,provider,()=>time);
    process.env.NODE_ENV='production';
    await assert.rejects(tenant.call(api,'subscription/trial-autopay',create),/has not been verified/);
    assert.equal(creations,0);
    process.env.NODE_ENV='test';
    for(const mode of ['TEST','LIVE']){
      // A test key or generic Razorpay mode cannot enable this path.
      api.trialAutoPay=new TrialAutoPaySandbox(db,{...provider,mode} as unknown as SimulatedTrialAutoPayProvider,()=>time);
      const status=await tenant.call(api,'subscription/trial-autopay') as typeof unavailable;
      assert.equal(status.available,false);
      assert.deepEqual(status.liveReadiness,unavailable.liveReadiness);
      await assert.rejects(tenant.call(api,'subscription/trial-autopay',create),/will not charge you or switch/);
      assert.equal(creations,0);
      const profile=(await db.tenant.findUniqueOrThrow({where:{id:tenant.company.id},select:{profile:true}})).profile as Record<string,unknown>;
      assert.equal(profile.trialAutoPaySandbox,undefined);
    }
    api.trialAutoPay=new TrialAutoPaySandbox(db,provider,()=>time);
    const preview=await tenant.call(api,'subscription/trial-autopay') as {available:boolean;recurringAmount:number;authorizationAmount:number;currency:string;liveReadiness:unknown};
    assert.deepEqual(preview.liveReadiness,unavailable.liveReadiness);
    assert.equal(preview.available,true);assert.equal(preview.recurringAmount,294882);assert.equal(preview.authorizationAmount,200);assert.equal(preview.currency,'INR');
    await assert.rejects(tenant.call(api,'subscription/trial-autopay',{...create,expectedRecurringAmount:preview.recurringAmount+1}),/Refresh the disclosed price/);
    assert.equal(creations,0);
    create.expectedRecurringAmount=preview.recurringAmount;
    const started=await tenant.call(api,'subscription/trial-autopay',create) as {checkout:{simulation:boolean;authorizationAmount:number;currency:string;expiresAt:string;firstChargeAt:string}};
    assert.equal(started.checkout.simulation,true);assert.equal(started.checkout.authorizationAmount,200);assert.equal(started.checkout.currency,'INR');
    assert.equal(Date.parse(started.checkout.firstChargeAt)-Date.parse(started.checkout.expiresAt),72*60*60*1000);
    assert.ok(Date.parse(started.checkout.firstChargeAt)-time>=72*60*60*1000);
    assert.deepEqual(await tenant.call(api,'subscription/trial-autopay',create),started);
    await assert.rejects(tenant.call(api,'subscription/trial-autopay',{...create,requestKey:randomUUID()}),/No duplicate/);
    await assert.rejects(tenant.call(api,'subscription/trial-onboarding',{...selection,plan:'GROWTH'}),/selected plan/);
    assert.equal(creations,1);

    const verify={action:'VERIFY',paymentId,subscriptionId,signature:authSignature};
    await assert.rejects(unknown.call(api,'subscription/trial-autopay',verify),/No matching/);
    await assert.rejects(tenant.call(api,'subscription/trial-autopay',{...verify,subscriptionId:'sub_WRONGREF'}),/No matching/);
    assert.equal(confirmations,0);
    const invalid:Partial<Proof>[]=[{amount:500},{amount:preview.recurringAmount},{currency:'USD'},{captured:false},{method:'card'},
      {mandateStatus:'created'},{mandateStatus:'cancelled'},{paidCount:1},{amountRefunded:1},{tenantId:unknown.company.id},
      {recurringAmount:1},{cycle:'YEARLY'},{subscriptionInvoiceId:'inv_WRONG001'},{invoicePaymentId:'pay_WRONG001'},
      {firstChargeAt:Math.floor(time/1000)+24*60*60},{authorizedAt:Math.floor(time/1000)+1}];
    for(const modification of invalid){
      overrides=modification;
      await assert.rejects(tenant.call(api,'subscription/trial-autopay',verify),/could not be verified/);
      await assert.rejects(tenant.call(api,'subscription/trial-onboarding',{action:'ENTER_WORKSPACE'}),/Verify the ₹2/);
    }
    overrides={};
    await assert.rejects(tenant.call(api,'subscription/trial-autopay',{...verify,signature:'b'.repeat(64)}),/could not be verified/);
    assert.equal((await tenant.call(api,'subscription') as {trialBill?:unknown}).trialBill,undefined);
    await assert.rejects(tenant.call(api,'subscription/trial-onboarding',{action:'ACK_TRIAL_BILL'}),/before acknowledging/);

    // Expired checkouts cannot authorize a later callback even with an otherwise authentic payload.
    const initial=time;time=Date.parse(started.checkout.expiresAt)+1000;
    await assert.rejects(tenant.call(api,'subscription/trial-autopay',verify),/unexpired/);
    await assert.rejects(tenant.call(api,'subscription/trial-autopay',create),/No duplicate/);
    time=initial+5000;overrides={authorizedAt:Math.floor(initial/1000)};

    const valid=await tenant.call(api,'subscription/trial-autopay',verify) as {trialOnboarding:unknown;trialBill:{
      reference:string;amount:number;currency:string;authorizationAmount:number;firstChargeAt:string;issuedAt:string;authorizedAt:string;simulation:boolean}};
    assert.deepEqual(valid.trialOnboarding,{state:'TRIAL_BILL',selectedPlan:'STARTER',cycle:'MONTHLY'});
    const bill=valid.trialBill;
    assert.match(bill.reference,/^TRIAL-[0-9A-F-]{36}$/);
    assert.equal(bill.amount,0);assert.equal(bill.authorizationAmount,200);assert.equal(bill.currency,'INR');
    assert.equal(bill.firstChargeAt,started.checkout.firstChargeAt);assert.equal(bill.simulation,true);
    assert.equal(Date.parse(bill.issuedAt)-Date.parse(bill.authorizedAt),5000);
    assert.ok(Date.parse(bill.firstChargeAt)-Date.parse(bill.authorizedAt)>=72*60*60*1000);
    const confirmed=confirmations;
    assert.deepEqual(await tenant.call(api,'subscription/trial-autopay',verify),valid);
    assert.equal(confirmations,confirmed);
    assert.deepEqual((await tenant.call(api,'subscription') as {trialBill:unknown}).trialBill,bill);
    assert.equal((await unknown.call(api,'subscription') as {trialBill?:unknown}).trialBill,undefined);
    await assert.rejects(unknown.call(api,'subscription/trial-onboarding',{action:'ACK_TRIAL_BILL'}),/before acknowledging/);
    await assert.rejects(tenant.call(api,'employees'),/Complete plan selection/);
    await assert.rejects(tenant.call(api,'subscription/manual-payment',{}),/Complete plan selection/);
    await assert.rejects(tenant.call(api,'subscription/trial-onboarding',{action:'ENTER_WORKSPACE'}),/Acknowledge the ₹0/);
    const ack={action:'ACK_TRIAL_BILL'};
    const welcome={trialOnboarding:{state:'WELCOME',selectedPlan:'STARTER',cycle:'MONTHLY',trialBillAcknowledged:true},trialBill:bill};
    assert.deepEqual(await tenant.call(api,'subscription/trial-onboarding',ack),welcome);
    assert.deepEqual(await tenant.call(api,'subscription/trial-onboarding',ack),welcome);
    assert.deepEqual(await tenant.call(api,'subscription/trial-autopay',verify),welcome);
    const me=await tenant.call(api,'auth/me') as {company:{profile:{trialOnboarding:unknown}}};
    assert.deepEqual(me.company.profile.trialOnboarding,welcome.trialOnboarding);
    await assert.rejects(tenant.call(api,'employees'),/Complete plan selection/);
    const complete={trialOnboarding:{state:'COMPLETE',selectedPlan:'STARTER',cycle:'MONTHLY',trialBillAcknowledged:true}};
    assert.deepEqual(await tenant.call(api,'subscription/trial-onboarding',{action:'ENTER_WORKSPACE'}),complete);
    assert.deepEqual(await tenant.call(api,'subscription/trial-onboarding',ack),{...complete,trialBill:bill});
    assert.equal(await db.auditLog.count({where:{tenantId:tenant.company.id,action:'TRIAL_BILL_SIMULATION_ACKNOWLEDGED'}}),1);
    await tenant.call(api,'employees');

    // Provider reports ₹5: no checkout is exposed and the ambiguous attempt cannot be retried.
    await failed.call(api,'subscription/trial-onboarding',selection);
    reportedAmount=500;
    await assert.rejects(failed.call(api,'subscription/trial-autopay',{...create,requestKey:randomUUID()}),/does not guarantee exactly ₹2/);
    await assert.rejects(failed.call(api,'subscription/trial-autopay',{...create,requestKey:randomUUID()}),/No duplicate/);
    const updated=await db.tenant.findUniqueOrThrow({where:{id:tenant.company.id}});
    assert.equal(updated.plan,tenant.company.plan);assert.deepEqual(updated.expiresAt,tenant.company.expiresAt);
    assert.deepEqual(await Promise.all([db.invoice.count(),db.payment.count(),db.billingCharge.count(),db.billingCheckout.count()]),[0,0,0,0]);
    assert.equal(await db.auditLog.count({where:{tenantId:tenant.company.id,action:'TRIAL_AUTOPAY_SIMULATION_VERIFIED'}}),1);
  }finally{
    for(const [key,value] of Object.entries(env))if(value===undefined)delete process.env[key];else process.env[key]=value;
    await close();
  }
});
