import {createHash} from 'node:crypto';
import type {Database} from '../../../packages/database';
import {pricedPlan} from '../../../packages/subscription-policy';
import {jsonObject} from './payout-connections';
import {calendarMonths,taxedPrice} from './subscription-quote';
import {saveSubscriptionInvoiceSnapshot} from './subscription-invoices';

export const renewalInvoicePrefix='TCW-RNW-';
const day=86_400_000;
const indiaOffset=19_800_000;

export function indiaBillingDay(value:Date){
 return new Date(Math.floor((+value+indiaOffset)/day)*day);
}

export function renewalInvoiceNumber(tenantId:string,expiry:Date){
 return renewalInvoicePrefix+createHash('sha256').update(tenantId+':'+expiry.toISOString()).digest('hex').slice(0,24).toUpperCase();
}

export async function syncRenewalInvoices(db:Database,tenantId?:string,now=new Date()){
 const today=indiaBillingDay(now);
 const eligible={...(tenantId?{id:tenantId}:{}),status:{in:['ACTIVE','TRIAL','EXPIRED']},currency:'INR',expiresAt:{lte:now}};
 const [candidates,setting]=await Promise.all([
  db.tenant.findMany({where:eligible,select:{id:true,expiresAt:true}}),
  db.platformSetting.findUnique({where:{key:'billing-payment'}}),
 ]);
 const pricing=jsonObject(setting?.value);
 const rate=Math.max(0,Math.min(100,Number(pricing.gstPercent??process.env.PAYMENT_GST_PERCENT??18)||0));
 for(const candidate of candidates){
  const number=renewalInvoiceNumber(candidate.id,candidate.expiresAt!);
  if(await db.invoice.findUnique({where:{number},select:{id:true}}))continue;
  await db.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM tenants WHERE id=${candidate.id}::uuid FOR UPDATE`;
   const company=await tx.tenant.findFirst({where:{...eligible,id:candidate.id,expiresAt:candidate.expiresAt}});
   if(!company?.expiresAt||await tx.invoice.findUnique({where:{number},select:{id:true}}))return;
   const plan=await tx.plan.findUnique({where:{name:company.plan}});
   if(!plan)return;
   const details=pricedPlan(plan),cycle=jsonObject(company.profile).subscriptionCycle==='YEARLY'?'YEARLY':'MONTHLY';
   const price=cycle==='YEARLY'?details.yearlyPrice:details.monthlyPrice;
   if(!price||price<100||price>100000000)return;
   const quote=taxedPrice(price,rate,pricing.pricesIncludeGst===true),dueDate=indiaBillingDay(company.expiresAt);
   const invoice=await tx.invoice.create({data:{tenantId:company.id,number,dueDate,amount:quote.subtotal,tax:quote.tax,total:quote.amount,status:dueDate<today?'OVERDUE':'ISSUED'}});
   await saveSubscriptionInvoiceSnapshot(tx,company,invoice,{planName:plan.name,cycle,snapshot:{gstPercent:rate}},company.expiresAt,calendarMonths(company.expiresAt,cycle==='YEARLY'?12:1));
  });
 }
 await db.invoice.updateMany({where:{...(tenantId?{tenantId}:{}),number:{startsWith:renewalInvoicePrefix},status:{in:['ISSUED','PART_PAID']},dueDate:{lt:today}},data:{status:'OVERDUE'}});
}

export function startRenewalInvoiceSync(db:Database){
 let inFlight:Promise<void>|undefined;
 const tick=()=>{
  if(inFlight)return;
  inFlight=syncRenewalInvoices(db)
   .catch(()=>console.error(JSON.stringify({event:'renewal_invoice_sync_failed'})))
   .finally(()=>{inFlight=undefined;});
 };
 const timer=setInterval(tick,60_000);
 timer.unref();
 tick();
 return async()=>{clearInterval(timer);await inFlight;};
}
