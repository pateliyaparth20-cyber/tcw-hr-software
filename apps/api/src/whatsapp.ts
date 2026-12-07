import {createHmac, randomUUID, timingSafeEqual} from 'node:crypto';
import {BadGatewayException, BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException} from '@nestjs/common';
import {z} from 'zod';
import type {Database} from '../../../packages/database';
import {audit, platform, requirePermission, type Context} from './context';
import {emailDeliveryMetrics} from './email-delivery-metrics';
import {openPayoutCredentials, sealPayoutCredentials} from './payout-connections';

const settingKey = 'platform-whatsapp';
const path = '/api/whatsapp/webhook';
const graph = 'https://graph.facebook.com/v27.0/';
const numericId = z.string().trim().regex(/^\d{5,32}$/);
const details = z.object({
  accountId: numericId,
  phoneId: numericId,
  template: z.string().trim().regex(/^[a-z0-9_]{1,100}$/),
  language: z.string().trim().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
  currency: z.string().trim().regex(/^[A-Z]{3}$/),
  alertPercent: z.number().int().min(50).max(100),
});
const credentials = z.object({
  token: z.string().trim().min(12).max(4096),
  appSecret: z.string().trim().min(16).max(512),
  verifyToken: z.string().trim().min(24).max(512).regex(/^[A-Za-z0-9_-]+$/),
});
const settingsSchema = details.extend({
  expectedRevision: z.string().uuid().nullable(),
  credentials: credentials.partial().strict().optional(),
}).strict();
const connectionSchema = z.object({
  phone:z.string(),name:z.string().optional(),tier:z.string().nullable(),cap:z.number().nullable(),
  estimatedCost:z.number().nullable(),sent:z.number().nullable(),delivered:z.number().nullable(),
  template:z.object({parameters:z.number().nullable(),error:z.string().nullable()}),
  revision:z.string().uuid(),checkedAt:z.string(),
});
const storedSchema = details.extend({
  revision:z.string().uuid(),ciphertext:z.string(),connection:connectionSchema.optional(),
});
type Settings = z.infer<typeof storedSchema>;

const resultSchema = z.object({messages:z.array(z.object({id:z.string().min(1).max(255)})).min(1)});
const templateSchema = z.object({
  data:z.array(z.object({
    name:z.string(),language:z.string(),status:z.string(),
    components:z.array(z.object({type:z.string(),text:z.string().optional(),format:z.string().optional()})),
    parameter_format:z.string().optional(),
  })),
});
const statuses = ['SENDING','UNKNOWN','ACCEPTED','SENT','FAILED','DELIVERED','READ'] as const;
const rank = (status:string) => statuses.indexOf(status as typeof statuses[number]);
const phoneList = z.object({
  data:z.array(z.object({id:z.string(),display_phone_number:z.string(),verified_name:z.string().optional()})),
  paging:z.object({next:z.string().optional(),cursors:z.object({after:z.string().optional()}).optional()}).optional(),
});
const providerError = z.object({error:z.object({code:z.number().int().optional()})});
const statusSchema = z.object({
  id:z.string().min(1).max(255),
  status:z.enum(['sent','delivered','read','failed']),
  biz_opaque_callback_data:z.string().uuid().optional().catch(undefined),
  errors:z.array(z.object({code:z.number().int()})).optional(),
});
const callbackSchema = z.object({
  object:z.literal('whatsapp_business_account'),
  entry:z.array(z.object({
    id:z.string(),
    changes:z.array(z.object({
      field:z.string(),
      value:z.object({metadata:z.object({phone_number_id:z.string()}).optional(),statuses:z.array(z.unknown()).optional()}),
    })),
  })),
});
const caps:Record<string,number> = {TIER_50:50,TIER_250:250,TIER_2K:2000,TIER_10K:10000,TIER_100K:100000};

function same(a:string,b:string) {
  return a.length === b.length && /^[\x20-\x7e]*$/.test(a) && /^[\x20-\x7e]*$/.test(b)
    && timingSafeEqual(Buffer.from(a),Buffer.from(b));
}

export class WhatsApp {
  constructor(private db:Database, private request:typeof fetch = fetch) {}

  private async settings() {
    const row = await this.db.platformSetting.findUnique({where:{key:settingKey}});
    return row ? storedSchema.parse(row.value) : null;
  }

  private async configured() {
    const setting = await this.settings();
    if (!setting) throw new BadRequestException('Save WhatsApp settings first.');
    return {setting, secret:credentials.parse(openPayoutCredentials(settingKey,setting.ciphertext))};
  }

  private async call(token:string, id:string, edge:string, params:Record<string,string>, body?:unknown) {
    const url = new URL(id + edge,graph);
    url.search = new URLSearchParams(params).toString();
    return this.request(url,{headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},signal:AbortSignal.timeout(12000),redirect:'error',...(body?{method:'POST',body:JSON.stringify(body)}:{})});
  }

  private async connectedPhone(setting:Settings, token:string) {
    let after:string|undefined;
    for (let page=0;page<10;page++) {
      const response = await this.call(token,setting.accountId,'/phone_numbers',{
        fields:'id,display_phone_number,verified_name',limit:'100',...(after?{after}:{}),
      }).catch(()=>null);
      const parsed = response?.ok ? phoneList.safeParse(await response.json().catch(()=>null)).data : undefined;
      const phone = parsed?.data.find(item=>item.id===setting.phoneId);
      if (phone) return phone;
      after = parsed?.paging?.next ? parsed.paging.cursors?.after : undefined;
      if (!after) break;
    }
    throw new BadGatewayException('Meta did not verify this phone number on the configured WhatsApp account. Check the IDs, token and permissions.');
  }

  private async approvedTemplate(setting:Settings, token:string) {
    const response = await this.call(token,setting.accountId,'/message_templates',{
      name:setting.template,fields:'name,language,status,components,parameter_format',limit:'100',
    }).catch(() => { throw new BadGatewayException('Could not connect to Meta to verify the template.'); });
    if (!response.ok) throw new BadGatewayException('Meta could not verify this template. Check account permissions.');
    const parsed = templateSchema.safeParse(await response.json().catch(() => null));
    const template = parsed.data?.data.find(row => row.name === setting.template && row.language === setting.language && row.status === 'APPROVED');
    if (!template) throw new BadRequestException('An approved Meta template must match the configured name and language.');
    const variable = /{{\s*([^{}]+?)\s*}}/g;
    const body = template.components.find(component => component.type === 'BODY');
    const matches = [...(body?.text??'').matchAll(variable)].map(match=>Number(match[1]));
    const count = Math.max(0,...matches);
    const dynamicExtra = template.components.some(component => !['BODY','FOOTER'].includes(component.type)
      && (component.type === 'BUTTONS' || component.format && component.format !== 'TEXT' || /{{/.test(component.text??'')));
    if (!body || !Number.isSafeInteger(count) || count>10 || matches.some(value=>value<1) ||
        new Set(matches).size!==count || dynamicExtra)
      throw new BadRequestException('Choose a text template with up to ten positional body variables and a static header and footer.');
    return count;
  }

  async admin(ctx:Context, method:string, action:string|undefined, body:unknown) {
    platform(ctx);
    requirePermission(ctx,'system',method==='GET'?'VIEW':'EDIT');
    if (method==='GET'&&!action) return this.dashboard();
    if (method==='GET'&&action==='email-delivery') return emailDeliveryMetrics(this.db);
    if (method==='PUT'&&!action) return this.save(ctx,body);
    if (method==='POST'&&action==='refresh') return this.refresh();
    if (method==='POST'&&action==='test') return this.send(ctx,body);
    throw new NotFoundException();
  }

  private async dashboard() {
    const settings = await this.settings();
    const webhookPath = path;
    if (!settings) return {settings:null,webhookPath,connection:null,metrics:null,recent:[]};
    const {ciphertext,connection,...publicSettings} = settings;
    const where = {accountId:settings.accountId,phoneId:settings.phoneId};
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1));
    const [monthly,accepted,recipients,recent] = await Promise.all([
      this.db.whatsAppMessage.groupBy({by:['status'],where:{...where,createdAt:{gte:monthStart}},_count:{_all:true}}),
      this.db.whatsAppMessage.count({where:{...where,createdAt:{gte:monthStart},providerId:{not:null}}}),
      this.db.whatsAppMessage.groupBy({by:['recipientHash'],where:{...where,status:{in:['ACCEPTED','SENT','DELIVERED','READ']},createdAt:{gte:new Date(+now-86400000)}}}),
      this.db.whatsAppMessage.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],take:50,select:{
        id:true,kind:true,status:true,recipientLast4:true,template:true,language:true,createdAt:true,errorCode:true,
      }}),
    ]);
    const counts = Object.fromEntries(monthly.map(row=>[row.status,row._count._all]));
    const count = (keys:string[])=>keys.reduce((sum,key)=>sum+(counts[key]??0),0);
    return {settings:publicSettings,webhookPath,connection:connection??null,recent,metrics:{accepted,
      delivered:count(['DELIVERED','READ']),failed:count(['FAILED']),unconfirmed:count(['SENDING','UNKNOWN']),unique24h:recipients.length}};
  }

  private async save(ctx:Context, body:unknown) {
    const {credentials:input,expectedRevision,...data} = settingsSchema.parse(body);
    await this.db.$transaction(async tx=>{
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('platform-whatsapp'))`;
      const current = await tx.platformSetting.findUnique({where:{key:settingKey}});
      const previous = current ? storedSchema.parse(current.value) : null;
      if ((previous?.revision??null) !== expectedRevision) throw new ConflictException('WhatsApp settings changed. Refresh and review before saving.');
      const sameAccount = previous?.accountId===data.accountId && previous.phoneId===data.phoneId;
      const complete = credentials.safeParse(input);
      const existing = !complete.success && sameAccount && previous ? openPayoutCredentials(settingKey,previous.ciphertext) : {};
      const secret = complete.success ? complete : credentials.safeParse({...existing,...input});
      if (!secret.success) throw new BadRequestException('Enter the Meta access token, app secret and a webhook verify token of at least 24 characters.');
      const value = {...data,revision:randomUUID(),ciphertext:sealPayoutCredentials(settingKey,secret.data)};
      await tx.platformSetting.upsert({where:{key:settingKey},create:{key:settingKey,value},update:{value}});
      await audit(tx,ctx,'WHATSAPP_SETTINGS_UPDATED','system',undefined,undefined,data);
    });
    return this.dashboard();
  }

  private async refresh() {
    const {setting,secret} = await this.configured();
    const now = new Date();
    const start = Math.floor(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1)/1000);
    const end = Math.floor(+now/1000);
    const [phone,account,pricing,analytics,template] = await Promise.all([
      this.connectedPhone(setting,secret.token),
      this.call(secret.token,setting.accountId,'',{fields:'whatsapp_business_manager_messaging_limit'}).catch(()=>null),
      this.call(secret.token,setting.accountId,'/pricing_analytics',{
        start:String(start),end:String(end),granularity:'DAILY',metric_types:'["COST"]',
      }).catch(()=>null),
      this.call(secret.token,setting.accountId,'',{fields:`analytics.start(${start}).end(${end}).granularity(DAY)`}).catch(()=>null),
      this.approvedTemplate(setting,secret.token).then(count=>({parameters:count,error:null}),e=>({parameters:null,error:String(e.message)})),
    ]);
    const tier = account?.ok ? z.object({whatsapp_business_manager_messaging_limit:z.string()})
      .safeParse(await account.json().catch(()=>null)).data?.whatsapp_business_manager_messaging_limit : undefined;
    const cost = pricing?.ok ? z.object({data:z.array(z.object({data_points:z.array(z.object({cost:z.number().finite()}))})),
      paging:z.object({next:z.string().optional()}).optional()}).safeParse(await pricing.json().catch(()=>null)).data : undefined;
    const volume = analytics?.ok ? z.object({analytics:z.object({data_points:z.array(z.object({
      sent:z.number().int().nonnegative(),delivered:z.number().int().nonnegative(),
    }))})}).safeParse(await analytics.json().catch(()=>null)).data?.analytics.data_points : undefined;
    const connection = {phone:phone.display_phone_number,...(phone.verified_name?{name:phone.verified_name}:{}),template,tier:tier??null,
      cap:tier ? caps[tier]??null : null,estimatedCost:cost&&!cost.paging?.next ? cost.data.flatMap(row=>row.data_points).reduce((sum,point)=>sum+point.cost,0) : null,
      sent:volume?.reduce((sum,point)=>sum+point.sent,0)??null,
      delivered:volume?.reduce((sum,point)=>sum+point.delivered,0)??null,
      revision:setting.revision,checkedAt:now.toISOString()};
    await this.db.platformSetting.updateMany({
      where:{key:settingKey,value:{path:['revision'],equals:setting.revision}},data:{value:{...setting,connection}},
    });
    return connection;
  }

  private async send(ctx:Context, body:unknown) {
    const input = z.object({
      requestId:z.string().uuid(),recipient:z.string().trim().regex(/^\+[1-9]\d{7,14}$/),
      parameters:z.array(z.string().trim().min(1).max(512)).max(10),confirm:z.literal(true),
    }).strict().parse(body);
    const {setting,secret} = await this.configured();
    const masterKey = process.env.CONFIG_ENCRYPTION_KEY!.trim();
    const hash = createHmac('sha256',masterKey).update('whatsapp-recipient:'+input.recipient).digest('hex');
    const payloadHash = createHmac('sha256',masterKey)
      .update('whatsapp-test:'+JSON.stringify([setting.accountId,setting.phoneId,setting.template,setting.language,input.recipient,input.parameters]))
      .digest('hex');
    const previous = await this.db.whatsAppMessage.findUnique({where:{id:input.requestId}});
    if (previous) {
      if (previous.payloadHash!==payloadHash)
        throw new ConflictException('This test request belongs to a different message.');
      return {id:previous.id,status:previous.status};
    }
    const [,count] = await Promise.all([this.connectedPhone(setting,secret.token),this.approvedTemplate(setting,secret.token)]);
    if (input.parameters.length!==count) throw new BadRequestException(`This approved template requires ${count} body values.`);
    const row = {
      id:input.requestId,accountId:setting.accountId,phoneId:setting.phoneId,
      recipientHash:hash,payloadHash,recipientLast4:input.recipient.slice(-4),template:setting.template,
      language:setting.language,status:'SENDING',
    };
    const claimed = await this.db.$transaction(async tx=>{
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('platform-whatsapp'))`;
      const current = await tx.platformSetting.findFirst({where:{key:settingKey,value:{path:['revision'],equals:setting.revision}}});
      if (!current) throw new ConflictException('WhatsApp settings changed. Verify the connection and try again.');
      const claim = await tx.whatsAppMessage.createMany({data:[row],skipDuplicates:true});
      if (claim.count) await audit(tx,ctx,'WHATSAPP_TEST_REQUESTED','system',row.id,undefined,{template:row.template});
      return claim.count===1;
    });
    if (!claimed) {
      const existing = await this.db.whatsAppMessage.findUniqueOrThrow({where:{id:row.id}});
      if (existing.payloadHash!==payloadHash) throw new ConflictException('This test request belongs to a different message.');
      return {id:existing.id,status:existing.status};
    }
    return this.dispatch(secret.token,setting.phoneId,row.id,input.recipient,
      {name:setting.template,language:{code:setting.language},...(count?{
        components:[{type:'body',parameters:input.parameters.map(text=>({type:'text',text}))}],
      }:{})},
    );
  }

  private async dispatch(token:string,phoneId:string,id:string,to:string,template:Record<string,unknown>){
    const response = await this.call(token,phoneId,'/messages',{},{
      messaging_product:'whatsapp',recipient_type:'individual',to:to.slice(1),type:'template',biz_opaque_callback_data:id,template,
    }).catch(()=>null);
    const payload = await response?.json().catch(()=>null);
    const accepted = response?.ok ? resultSchema.safeParse(payload).data?.messages[0]?.id : undefined;
    const rejected = response && response.status>=400 && response.status<500;
    const status = accepted?'ACCEPTED':rejected?'FAILED':'UNKNOWN';
    await this.db.whatsAppMessage.updateMany({where:{id,status:'SENDING'},data:{
      status,providerId:accepted,errorCode:rejected?providerError.safeParse(payload).data?.error.code:null,
    }});
    return this.db.whatsAppMessage.findUniqueOrThrow({where:{id},select:{id:true,status:true}});
  }

  private async sendTracked(to:string,template:{name:string;language:string},kind:'OTP'|'WELCOME'|'NOTICE',components?:unknown[]){
    const {setting,secret}=await this.configured();
    const id=randomUUID(),recipientHash=createHmac('sha256',process.env.CONFIG_ENCRYPTION_KEY!.trim()).update('whatsapp-recipient:'+to).digest('hex');
    await this.db.whatsAppMessage.create({data:{id,accountId:setting.accountId,phoneId:setting.phoneId,recipientHash,
      recipientLast4:to.slice(-4),payloadHash:id,template:template.name,language:template.language,kind,status:'SENDING'}});
    const saved=await this.dispatch(secret.token,setting.phoneId,id,to,
      {name:template.name,language:{code:template.language},...(components?{components}:{})});
    return ['ACCEPTED','SENT','DELIVERED','READ'].includes(saved.status);
  }

  async sendSignupCode(to:string,template:{name:string;language:string},code:string){
    const parameters=[{type:'text',text:code}];
    return this.sendTracked(to,template,'OTP',[
      {type:'body',parameters},{type:'button',sub_type:'url',index:'0',parameters},
    ]);
  }

  async sendEmailNotice(to:string,template:{name:string;language:string},kind:'WELCOME'|'NOTICE'='NOTICE'){
    return this.sendTracked(to,template,kind);
  }

  async challenge(query:Record<string,unknown>) {
    const {secret} = await this.configured();
    if (query['hub.mode']!=='subscribe' || typeof query['hub.verify_token']!=='string' ||
        !same(query['hub.verify_token'],secret.verifyToken) || typeof query['hub.challenge']!=='string' ||
        !/^\d{1,64}$/.test(query['hub.challenge'])) throw new ForbiddenException('Invalid WhatsApp webhook verification.');
    return query['hub.challenge'];
  }

  async webhook(raw:Buffer|undefined, signature:string) {
    const {setting,secret} = await this.configured();
    if (!Buffer.isBuffer(raw) || !same(signature,'sha256='+createHmac('sha256',secret.appSecret).update(raw).digest('hex')))
      throw new ForbiddenException('Invalid WhatsApp webhook signature.');
    const payload = callbackSchema.safeParse(JSON.parse(raw.toString('utf8')));
    if (!payload.success) return {ok:true};
    for (const entry of payload.data.entry) {
      if (entry.id!==setting.accountId) continue;
      for (const change of entry.changes) {
        if (change.field!=='messages' || change.value.metadata?.phone_number_id!==setting.phoneId) continue;
        for (const item of change.value.statuses??[]) {
          const parsed = statusSchema.safeParse(item);
          if (!parsed.success) continue;
          const event = parsed.data;
          const status = event.status.toUpperCase();
          const where = {
            accountId:setting.accountId,phoneId:setting.phoneId,
            ...(event.biz_opaque_callback_data
              ? {id:event.biz_opaque_callback_data,OR:[{providerId:event.id},{providerId:null}]}
              : {providerId:event.id}),
            status:{in:statuses.filter(state=>rank(state)<rank(status))},
          };
          await this.db.whatsAppMessage.updateMany({where,data:{status,providerId:event.id,errorCode:event.errors?.[0]?.code??null}});
        }
      }
    }
    return {ok:true};
  }
}
