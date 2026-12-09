import {NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import type {Database} from '../../../packages/database';
import {requirePermission,tenant,type Context} from './context';
import {invoiceLogo,renderSubscriptionInvoice} from './subscription-invoice-pdf';
import {jsonObject} from './payout-connections';

const money=(n:number)=>'INR '+(n/100).toFixed(2),date=(v:Date|string)=>new Date(v).toISOString().slice(0,10);
// Called in the same transaction as the uniquely verified live charge. Callback
// and webhook retries therefore cannot queue a second receipt.
export async function saveSubscriptionInvoiceSnapshot(tx:any,company:any,invoice:any,checkout:any,start:Date,end:Date){
 const [sellerRow,brandingRow]=await Promise.all(['platform-profile','branding'].map(key=>tx.platformSetting.findUnique({where:{key}})));
 const seller=jsonObject(sellerRow?.value),branding=jsonObject(brandingRow?.value),profile=jsonObject(company.profile),contact=jsonObject(profile.billingContact);
 const logo=await invoiceLogo(branding.logo??seller.logo);
 const address=(data:any)=>[data.address,data.city,data.state,data.postalCode,data.country].filter(Boolean).join(', ');
 const owner=await tx.user.findFirst({where:{tenantId:company.id,active:true,role:{code:{in:['COMPANY_OWNER','HR_ADMIN']}}},orderBy:[{createdAt:'asc'},{id:'asc'}],select:{email:true,name:true,registeredMobile:true}});
 const billing=jsonObject(checkout.snapshot);const snapshot={serviceSubtotal:invoice.amount+Number(billing.appliedCreditSubtotal??0),serviceTax:invoice.tax+Number(billing.appliedCreditTax??0),appliedCredit:Number(billing.appliedCredit??0),needsReview:billing.needsReview===true,sellerName:String(seller.legalName||seller.companyName||'Tech Cyber Warrior'),sellerAddress:address(seller),sellerEmail:String(seller.billingEmail||seller.email||''),sellerTaxId:String(seller.gstNumber||seller.gstin||seller.taxId||''),sellerLogo:logo?.toString('base64')??null,buyerName:company.name,buyerContact:String(contact.name||profile.contactPerson||owner?.name||''),buyerEmail:String(contact.email||profile.billingEmail||profile.email||owner?.email||''),buyerPhone:String(contact.phone||profile.phone||owner?.registeredMobile||''),buyerCode:company.code,buyerAddress:String(contact.address||address(profile)),buyerTaxId:String(profile.gstNumber??profile.gstin??profile.taxId??''),plan:checkout.planName,cycle:checkout.cycle,periodStart:start.toISOString(),periodEnd:end.toISOString(),gstPercent:jsonObject(checkout.snapshot).gstPercent??null};
 const key='subscription-invoice:'+invoice.id;
 await tx.platformSetting.upsert({where:{key},create:{key,value:snapshot},update:{value:snapshot}});
 return {profile,owner};
}

export async function recordSubscriptionInvoice(tx:any,company:any,invoice:any,checkout:any,start:Date,end:Date){
 const {profile,owner}=await saveSubscriptionInvoiceSnapshot(tx,company,invoice,checkout,start,end);
 const email=z.string().email().safeParse(profile.billingEmail||owner?.email);
 if(email.success){
  const url=new URL('/subscription',process.env.PUBLIC_WEB_URL??'https://hr.techcyberwarrior.in');url.searchParams.set('invoice',invoice.id);
  await tx.outbox.create({data:{tenantId:company.id,kind:'EMAIL',payload:{type:'SUBSCRIPTION_RECEIPT',to:email.data,subject:'Payment received · '+invoice.number,invoiceNumber:invoice.number,invoiceUrl:url.toString(),text:`Payment received for ${company.name}.\nInvoice: ${invoice.number}\nPlan: ${checkout.planName} (${checkout.cycle})\nSubtotal: ${money(invoice.amount)}\nTax: ${money(invoice.tax)}\nPaid: ${money(invoice.paidAmount)}\nPeriod: ${date(start)} to ${date(end)}\nSign in to download your invoice: ${url}`}}});
 }
}
export async function subscriptionInvoice(db:Database,ctx:Context,invoiceId:string){
 const id=z.string().uuid().parse(invoiceId);
 if(ctx.user.role.scope==='PLATFORM')requirePermission(ctx,'billing','VIEW');else{tenant(ctx);requirePermission(ctx,'company','VIEW');}
 const invoice=await db.invoice.findFirst({where:{id,...(ctx.user.role.scope==='PLATFORM'?{}:{tenantId:ctx.tenantId!})}});if(!invoice)throw new NotFoundException('Invoice not found.');
 const company=await db.tenant.findUniqueOrThrow({where:{id:invoice.tenantId}}),saved=await db.platformSetting.findUnique({where:{key:'subscription-invoice:'+id}}),snapshot=jsonObject(saved?.value);
 const charge=await db.billingCharge.findFirst({where:{invoiceId:id,tenantId:invoice.tenantId,mode:'LIVE'}}),checkout=charge?await db.billingCheckout.findUnique({where:{id:charge.checkoutId}}):null;
 const logo=typeof snapshot.sellerLogo==='string'?Buffer.from(snapshot.sellerLogo,'base64'):await invoiceLogo(null);
 const plan=String(snapshot.plan??checkout?.planName??'').toLowerCase().replace(/^./,c=>c.toUpperCase());
 const cycle=snapshot.cycle??checkout?.cycle;
 const periodStart=snapshot.periodStart??charge?.periodStart,periodEnd=snapshot.periodEnd??charge?.periodEnd;
 const display=(v:unknown)=>String(v??'').trim();
 const lines=(...values:unknown[])=>values.map(display).filter(Boolean);
 const optional=(label:string,value:unknown)=>value?label+display(value):'';
 const charges:Array<[string,string]>=[
  ['Subtotal',money(invoice.amount)],['Tax',money(invoice.tax)],['Total',money(invoice.total)],['Amount paid',money(invoice.paidAmount)],
  ['Balance due',money(Math.max(0,invoice.total-invoice.paidAmount))],
 ];
 if(Number(snapshot.appliedCredit)>0)charges.unshift(['Credit applied',money(Number(snapshot.appliedCredit))]);
 const bytes=renderSubscriptionInvoice({
  number:invoice.number,issued:date(invoice.createdAt),status:invoice.status,
  product:'TCW HR Software'+(plan?' - '+plan+' plan':' subscription')+(cycle?' ('+(cycle==='YEARLY'?'Yearly':'Monthly')+')':''),
  period:periodStart&&periodEnd?'Plan starts '+date(periodStart)+'  |  Plan ends '+date(periodEnd):'',
  seller:lines(snapshot.sellerName??'Tech Cyber Warrior',snapshot.sellerAddress,snapshot.sellerEmail,optional('GST / Tax ID: ',snapshot.sellerTaxId)),
  buyer:lines(snapshot.buyerName??company.name,snapshot.buyerContact,snapshot.buyerAddress,snapshot.buyerEmail,snapshot.buyerPhone,optional('Company code: ',snapshot.buyerCode??company.code),optional('GST / Tax ID: ',snapshot.buyerTaxId)),
  charges,paymentReference:charge?.providerPaymentId??'',review:snapshot.needsReview===true,
 },logo);
 return {bytes,filename:invoice.number.replace(/[^a-zA-Z0-9._-]/g,'-')+'.pdf'};
}
