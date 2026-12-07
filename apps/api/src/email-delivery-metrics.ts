import type {Database} from '../../../packages/database';

export async function trackedOtpEmail<T>(db:Database,send:()=>Promise<T>){
  let status:'accepted'|'failed'='failed';
  try{
    const result=await send();
    status='accepted';
    return result;
  }finally{
    const day=new Date();
    day.setUTCHours(0,0,0,0);
    await db.otpEmailMetric.upsert({
      where:{day},create:{day,[status]:1},update:{[status]:{increment:1}},
    }).catch(()=>console.error(JSON.stringify({event:'otp_email_metric_failed'})));
  }
}

export async function emailDeliveryMetrics(db:Database){
  const now=new Date(),since=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1));
  const recent={kind:'EMAIL',createdAt:{gte:since}};
  const [accepted,pending,failed,otp]=await Promise.all([
    db.outbox.count({where:{...recent,sentAt:{not:null}}}),
    db.outbox.count({where:{...recent,sentAt:null,attempts:{lt:5}}}),
    db.outbox.count({where:{...recent,sentAt:null,attempts:{gte:5}}}),
    db.otpEmailMetric.aggregate({where:{day:{gte:since}},_sum:{accepted:true,failed:true}}),
  ]);
  return {accepted,pending,failed,otpAccepted:otp._sum.accepted??0,otpFailed:otp._sum.failed??0};
}
