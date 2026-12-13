import type {Database} from '../../../packages/database';
import {deliverFinalizedPayslipEmail,PAYSLIP_EMAIL_KIND} from './payslip-email-delivery';
import {payslipEmailDeliveryConfigured} from './payslip-email-settings';

// Independent of the ordinary email outbox: turning on one company never starts
// unrelated email jobs. A new generation does not adopt old pending messages.
export function startPayslipEmailOutbox(db:Database){
 if(!payslipEmailDeliveryConfigured())return async()=>{};
 let stopped=false,running:Promise<void>|undefined;
 async function drain(){
  if(!payslipEmailDeliveryConfigured())return;
  const rows=await db.$queryRaw<{id:string}[]>`
    SELECT o.id FROM outbox o
    INNER JOIN tenants t ON t.id=o.tenant_id
    WHERE o.kind=${PAYSLIP_EMAIL_KIND} AND o."sentAt" IS NULL AND o.attempts<5
      AND o.created_at>=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - INTERVAL '23 hours' AND t.status IN ('ACTIVE','TRIAL') AND t.payslip_email_enabled
      AND o.payload->>'companyRevision'=t.payslip_email_revision::text
    ORDER BY o.created_at ASC LIMIT 10`;
  for(const row of rows){if(stopped)break;await deliverFinalizedPayslipEmail(db,row.id);}
 }
 const tick=()=>{
  if(!stopped&&!running)running=drain().catch(()=>console.error(JSON.stringify({event:'payslip_email_outbox_scan_failed'}))).finally(()=>{running=undefined;});
 };
 const timer=setInterval(tick,10000);timer.unref();tick();
 return async()=>{stopped=true;clearInterval(timer);await running;};
}
