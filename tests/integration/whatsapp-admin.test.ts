import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac, randomUUID} from 'node:crypto';
import {embeddedDatabase} from '../helpers/database';
import {WhatsApp} from '../../apps/api/src/whatsapp';
import {createApp} from '../../apps/api/src/app';
import {roleDefinitions} from '../../packages/permissions';

test('Super Admin connects Meta, prevents repeat sends and reconciles signed WhatsApp delivery',async()=>{
  const original = process.env.CONFIG_ENCRYPTION_KEY;
  process.env.CONFIG_ENCRYPTION_KEY = 'synthetic-whatsapp-integration-key-2026';
  const {db,close} = await embeddedDatabase();
  const credentials = {token:'synthetic-test-meta-token',appSecret:'synthetic-test-meta-app-secret',verifyToken:'synthetic-test-webhook-verify-token'};
  const settings = {accountId:'123456789',phoneId:'987654321',template:'hello_world',language:'en_US',currency:'INR',alertPercent:80};
  const ctx = {tenantId:null,user:{id:randomUUID(),role:roleDefinitions.find(role=>role.code==='SUPER_ADMIN')!},session:{},ip:'127.0.0.1'};
  const tenant = {...ctx,tenantId:randomUUID(),user:{...ctx.user,role:roleDefinitions.find(role=>role.code==='EMPLOYEE')!}};
  const sends:Record<string,unknown>[] = [];
  let callbackDuringSend:((body:Record<string,unknown>)=>Promise<void>)|undefined;
  let rejectNext = false;
  const request:typeof fetch = async (input,options)=>{
    const url = new URL(String(input));
    assert.equal(url.origin,'https://graph.facebook.com');
    assert.equal(new Headers(options?.headers).get('Authorization'),'Bearer '+credentials.token);
    switch (url.pathname.split('/').at(-1)) {
      case 'phone_numbers':
        assert.match(url.pathname,new RegExp('/'+settings.accountId+'/'));
        return Response.json({data:[{id:settings.phoneId,display_phone_number:'+91 12345 67890',verified_name:'Synthetic'}]});
      case 'message_templates':
        return Response.json({data:[{name:settings.template,language:settings.language,status:'APPROVED',
          components:[{type:'BODY',text:'Hello {{1}}'}]}]});
      case 'pricing_analytics':
        assert.equal(url.searchParams.get('metric_types'),'["COST"]');
        return Response.json({data:[{data_points:[{cost:1.1},{cost:2.2}]}]});
      case settings.accountId:
        return Response.json(url.searchParams.get('fields')?.startsWith('analytics.')
          ? {analytics:{data_points:[{sent:5,delivered:4}]}}
          : {whatsapp_business_manager_messaging_limit:'TIER_250'});
      case 'messages': {
        const body = JSON.parse(String(options?.body));
        sends.push(body);
        if (rejectNext) return Response.json({error:{code:131026}},{status:400});
        await callbackDuringSend?.(body);
        return Response.json({messages:[{id:'wamid.synthetic.'+sends.length}]});
      }
      default: throw new Error('Unexpected Meta endpoint');
    }
  };
  const service = new WhatsApp(db,request);
  let server:Awaited<ReturnType<typeof createApp>>|undefined;
  try {
    await assert.rejects(service.admin(tenant,'GET',undefined,null),/platform account/);
    const saved = await service.admin(ctx,'PUT',undefined,{...settings,credentials,expectedRevision:null});
    assert(!JSON.stringify(saved).includes(credentials.token));
    const stored = await db.platformSetting.findUniqueOrThrow({where:{key:'platform-whatsapp'}});
    assert(!JSON.stringify(stored).includes(credentials.appSecret));
    await assert.rejects(service.admin(ctx,'PUT',undefined,{...settings,expectedRevision:null}),/settings changed/);
    const meta = await service.admin(ctx,'POST','refresh',null) as any;
    assert.equal(meta.cap,250);
    assert.equal(meta.sent,5);
    assert.equal(meta.delivered,4);
    assert.equal(meta.template.parameters,1);
    assert.equal(Math.round(meta.estimatedCost*100),330);

    server = await createApp(db);
    server.api.whatsapp = service;
    await server.app.listen(0,'127.0.0.1');
    const base = 'http://127.0.0.1:'+server.app.getHttpServer().address().port;
    const webhook = base+'/api/whatsapp/webhook';
    const challenge = new URL(webhook);
    challenge.search = new URLSearchParams({'hub.mode':'subscribe','hub.verify_token':credentials.verifyToken,'hub.challenge':'123456'}).toString();
    assert.equal(await (await fetch(challenge)).text(),'123456');
    assert.equal((await fetch(base+'/api/system/whatsapp')).status,401);

    async function update(status:string,providerId:string,requestId?:string,signed=true,phoneId=settings.phoneId) {
      const raw = JSON.stringify({object:'whatsapp_business_account',entry:[{id:settings.accountId,changes:[{
        field:'messages',value:{metadata:{phone_number_id:phoneId},statuses:[{id:providerId,status,biz_opaque_callback_data:requestId}]},
      }]}]});
      return fetch(webhook,{method:'POST',headers:{'Content-Type':'application/json','X-Hub-Signature-256':signed
        ?'sha256='+createHmac('sha256',credentials.appSecret).update(raw).digest('hex'):'sha256='+('a'.repeat(64))},body:raw});
    }
    const input = {requestId:randomUUID(),recipient:'+919876543210',parameters:['Synthetic'],confirm:true};
    await assert.rejects(service.admin(ctx,'POST','test',{...input,confirm:false}));
    callbackDuringSend=async body=>{
      assert.equal(body.biz_opaque_callback_data,input.requestId);
      assert.equal((await update('delivered','wamid.synthetic.1',input.requestId)).status,200);
    };
    const first = await service.admin(ctx,'POST','test',input) as any;
    assert.equal(first.status,'DELIVERED');
    await service.admin(ctx,'POST','test',input);
    assert.equal(sends.length,1);
    await assert.rejects(service.admin(ctx,'POST','test',{...input,parameters:['Different value']}),/different message/);
    await assert.rejects(service.admin(ctx,'POST','test',{...input,recipient:'+919876543211'}),/different message/);
    assert.equal((await update('read','wamid.synthetic.1',undefined,false)).status,403);
    assert.equal((await update('read','wamid.synthetic.1',undefined,true,'987654322')).status,200);
    assert.equal((await update('sent','wamid.synthetic.1')).status,200);
    assert.equal((await db.whatsAppMessage.findUniqueOrThrow({where:{id:input.requestId}})).status,'DELIVERED');

    rejectNext=true;
    const failed = await service.admin(ctx,'POST','test',{...input,requestId:randomUUID()}) as any;
    assert.equal(failed.status,'FAILED');
    const dashboard = await service.admin(ctx,'GET',undefined,null) as any;
    assert.deepEqual(dashboard.metrics,{accepted:1,delivered:1,failed:1,unconfirmed:0,unique24h:1});
    assert(dashboard.recent.some((row:any)=>row.errorCode===131026));
    assert(!JSON.stringify(dashboard).includes(input.recipient));
    assert.equal(dashboard.connection.cap,250);
    rejectNext=false;callbackDuringSend=undefined;
    assert.equal(await service.sendSignupCode(input.recipient,{name:'signup_otp',language:'en'},'561873'),true);
    assert.equal(await service.sendEmailNotice(input.recipient,{name:'signup_welcome',language:'en'},'WELCOME'),true);
    assert.equal((await update('read','wamid.synthetic.4',String(sends[3].biz_opaque_callback_data))).status,200);
    const tracked=await service.admin(ctx,'GET',undefined,null) as any;
    assert(tracked.recent.some((row:any)=>row.kind==='OTP'&&row.status==='ACCEPTED'));
    assert(tracked.recent.some((row:any)=>row.kind==='WELCOME'&&row.status==='READ'));
    assert(!JSON.stringify(await db.whatsAppMessage.findMany()).includes('561873'));
    assert(!JSON.stringify(await db.auditLog.findMany()).includes(credentials.token));
  } finally {
    if (server) { server.io.close(); await server.app.close(); }
    await close();
    if (original===undefined) delete process.env.CONFIG_ENCRYPTION_KEY;
    else process.env.CONFIG_ENCRYPTION_KEY=original;
  }
});
