import type {Prisma} from '@prisma/client';
import {pricedPlan} from '../../../packages/subscription-policy';
import {taxedPrice} from './subscription-quote';

function object(value:unknown){return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};}

export async function recurringTrialAutoPayPrice(db:Pick<Prisma.TransactionClient,'plan'|'platformSetting'>,plan:string,cycle:'MONTHLY'|'YEARLY'){
  const [catalog,settings]=await Promise.all([
    db.plan.findUnique({where:{name:plan}}),db.platformSetting.findUnique({where:{key:'billing-payment'},select:{value:true}}),
  ]);
  const price=catalog?pricedPlan(catalog):null,amount=cycle==='YEARLY'?price?.yearlyPrice:price?.monthlyPrice;
  if(!amount||!Number.isSafeInteger(amount)||amount<1)return null;
  const setting=object(settings?.value),gst=Math.max(0,Math.min(100,Number(setting.gstPercent??process.env.PAYMENT_GST_PERCENT??18)||0));
  const recurringAmount=taxedPrice(amount,gst,setting.pricesIncludeGst===true).amount;
  // Conservatively avoid the upper band until merchant eligibility is proven.
  return Number.isSafeInteger(recurringAmount)&&recurringAmount>=100&&recurringAmount<=1_500_000?recurringAmount:null;
}
