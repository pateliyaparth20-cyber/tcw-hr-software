import type {Database} from '../../../packages/database';
import {claimBoundedTrialDebit,type Notice} from './trial-bounded-collector';

/** Staging. Inject into a worker only after independent merchant evidence is available. */
export class TrialFirstCollectionStore {
 constructor(private db:Database){}
 claim(tenantId:string,registrationId:string,notice:Notice,window:{first:number;last:number}){
  return claimBoundedTrialDebit(
   (callback,isolation)=>this.db.$transaction(tx=>callback({
    query:(sql,...values)=>tx.$queryRawUnsafe<unknown[]>(sql,...values),
    exec:(sql,...values)=>tx.$executeRawUnsafe(sql,...values),
   }),{isolationLevel:isolation}),
   tenantId,registrationId,notice,window);
 }
 async pendingCancellation(tenantId:string,registrationId:string,merchantRevision:string){
  // Missing, re-scoped, or changed rows are not eligible to charge.
  const [row]=await this.db.$queryRaw<{eligible:boolean}[]>`SELECT EXISTS(
   SELECT 1 FROM trial_collection_cycles c JOIN trial_signup_registration r
    ON (r.id,r.tenant_id,r.gateway_revision)=(c.trial_id,c.tenant_id,c.merchant_revision)
   JOIN tenants t ON t.id=c.tenant_id
    WHERE c.tenant_id=${tenantId}::uuid AND c.trial_id=${registrationId}::uuid AND c.merchant_revision=${merchantRevision}::uuid
     AND c.cancelled_at IS NULL AND c.debit_claimed_at IS NOT NULL AND r.state='VERIFIED'
     AND t.status IN ('TRIAL','EXPIRED') AND t.plan=r.plan AND r.amount_paise=c.amount_paise
     AND floor(extract(epoch FROM t."expiresAt"))::bigint=r.first_debit_floor
     AND NOT EXISTS(SELECT 1 FROM trial_signup_cancellations x
      WHERE x.tenant_id=c.tenant_id AND x.registration_id=c.trial_id)) AS eligible`;
  return row?.eligible!==true;
 }
}
