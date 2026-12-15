import {randomUUID} from 'node:crypto';
import {Prisma} from '@prisma/client';
import type {Database} from '../../../packages/database';
import {openPayoutCredentials,sealPayoutCredentials} from './payout-connections';
import type {PendingTrialRegistration} from './trial-razorpay-registration';
import type {TrialRegistrationWebhookStore} from './trial-registration-webhook';

type Cycle='MONTHLY'|'YEARLY';
type Terms={tenantId:string;ownerId:string;requestKey:string;gatewayRevision:string;plan:'STARTER'|'GROWTH'|'ENTERPRISE';cycle:Cycle;amountPaise:number};
type Row=Terms&{id:string;state:'CREATING'|'READY'|'VERIFIED';registration:PendingTrialRegistration|null;paymentId:string|null;authorizedAt:bigint|null;firstDebitFloor:bigint|null;trialReceipt:string|null};
type Candidate=NonNullable<Awaited<ReturnType<TrialRegistrationWebhookStore['findByInvoice']>>>;
type Proof=Parameters<TrialRegistrationWebhookStore['recordVerified']>[1];
const projection=Prisma.sql`id,tenant_id AS "tenantId",owner_id AS "ownerId",request_key AS "requestKey",gateway_revision AS "gatewayRevision",
 plan,cycle,amount_paise AS "amountPaise",state,registration,payment_id AS "paymentId",
 authorized_at AS "authorizedAt",first_debit_floor AS "firstDebitFloor",trial_receipt AS "trialReceipt"`;
const sameTerms=(a:Terms,b:Terms)=>a.tenantId===b.tenantId&&a.ownerId===b.ownerId&&a.requestKey===b.requestKey&&a.gatewayRevision===b.gatewayRevision&&a.plan===b.plan&&a.cycle===b.cycle&&a.amountPaise===b.amountPaise;
const sameRegistration=(a:PendingTrialRegistration,b:PendingTrialRegistration)=>a.mode==='LIVE'&&b.mode==='LIVE'&&a.revision===b.revision&&a.reference===b.reference&&
 a.invoiceId===b.invoiceId&&a.orderId===b.orderId&&a.customerId===b.customerId&&a.requestedAt===b.requestedAt&&a.expiresAt===b.expiresAt&&
 a.recurringPaise===b.recurringPaise&&a.cycle===b.cycle&&a.mandateExpiresAt===b.mandateExpiresAt;
type VerifiedAction=(db:Prisma.TransactionClient,terms:Terms,proof:Proof,receipt:string)=>Promise<void>;

/** Internal only. Requires its dedicated table and checked signup/activation wiring before use. */
export class TrialLiveRegistrationStore implements TrialRegistrationWebhookStore {
 constructor(private db:Database,private activate:VerifiedAction){}
 async reserve(input:Terms,tx:Prisma.TransactionClient){
  // Caller must freshly verify the original signup owner, OTP results and quoted price under tenant lock.
  const proposed=randomUUID();
  const inserted=await tx.$queryRaw<Row[]>`INSERT INTO trial_signup_registration
    (id,tenant_id,owner_id,request_key,gateway_revision,plan,cycle,amount_paise)
    VALUES (${proposed}::uuid,${input.tenantId}::uuid,${input.ownerId}::uuid,${input.requestKey}::uuid,${input.gatewayRevision}::uuid,
      ${input.plan},${input.cycle},${input.amountPaise})
    ON CONFLICT (tenant_id) DO NOTHING RETURNING ${projection}`;
  const row=inserted[0]??(await tx.$queryRaw<Row[]>`SELECT ${projection} FROM trial_signup_registration WHERE tenant_id=${input.tenantId}::uuid`)[0];
  if(!row||!sameTerms(row,input))return {state:'conflict'} as const;
  // The only authorization to contact the provider is a first-time successful INSERT.
  return {state:inserted.length?'reserved':'existing',id:row.id} as const;
 }
 async saveRegistration(terms:Terms,reservationId:string,registration:PendingTrialRegistration){
  if(registration.mode!=='LIVE'||registration.revision!==terms.gatewayRevision||registration.recurringPaise!==terms.amountPaise||
    registration.cycle!==terms.cycle)return false;
  // Keep the checkout URL out of the database and tenant profile. It may be returned only to the authenticated owner after this succeeds.
  const clean={...registration,checkoutUrl:''};
  return (await this.db.$executeRaw`UPDATE trial_signup_registration SET state='READY',registration=${JSON.stringify(clean)}::jsonb,
    invoice_id=${registration.invoiceId} WHERE id=${reservationId}::uuid AND tenant_id=${terms.tenantId}::uuid AND owner_id=${terms.ownerId}::uuid
    AND request_key=${terms.requestKey}::uuid AND gateway_revision=${terms.gatewayRevision}::uuid AND plan=${terms.plan}
    AND cycle=${terms.cycle} AND amount_paise=${terms.amountPaise} AND state='CREATING'`)===1;
 }
 async forOwner(tenantId:string,ownerId:string){
  const [row]=await this.db.$queryRaw<Row[]>`SELECT ${projection} FROM trial_signup_registration
    WHERE tenant_id=${tenantId}::uuid AND owner_id=${ownerId}::uuid`;
  return row??null;
 }
 async findByInvoice(gatewayRevision:string,invoiceId:string){
  const [row]=await this.db.$queryRaw<Row[]>`SELECT ${projection} FROM trial_signup_registration
    WHERE gateway_revision=${gatewayRevision}::uuid AND invoice_id=${invoiceId} AND state IN ('READY','VERIFIED')`;
  return row?.registration?{reservationId:row.id,registration:row.registration}:null;
 }
 async recordVerified(candidate:Candidate,evidence:Proof){
  const a=candidate.registration,now=Math.floor(Date.now()/1000);
  if(a.mode!=='LIVE'||evidence.status!=='VERIFIED'||evidence.currency!=='INR'||evidence.authorizationPaise!==200||evidence.customerId!==a.customerId||
     !/^pay_[a-zA-Z0-9]{6,64}$/.test(evidence.paymentId)||!/^token_[a-zA-Z0-9]{6,64}$/.test(evidence.tokenId)||
     !Number.isSafeInteger(evidence.authorizedAt)||evidence.authorizedAt<a.requestedAt||evidence.authorizedAt>a.expiresAt||
     evidence.authorizedAt>now||evidence.notBefore!==evidence.authorizedAt+259200)return 'conflict';
  return this.db.$transaction(async tx=>{
   const [anchor]=await tx.$queryRaw<{tenantId:string}[]>`SELECT tenant_id AS "tenantId" FROM trial_signup_registration WHERE id=${candidate.reservationId}::uuid`;
   if(!anchor)return 'conflict';
   // Lock in the same order as signup creation (tenant first) to serialize against account and plan changes.
   await tx.$queryRaw`SELECT id FROM tenants WHERE id=${anchor.tenantId}::uuid FOR UPDATE`;
   const [row]=await tx.$queryRaw<Row[]>`SELECT ${projection} FROM trial_signup_registration WHERE id=${candidate.reservationId}::uuid FOR UPDATE`;
   if(!row?.registration||row.tenantId!==anchor.tenantId||!sameRegistration(row.registration,a))return 'conflict';
   const credentialScope='TRIAL-REGISTRATION:'+row.gatewayRevision;
   if(row.state==='VERIFIED'){
    const [saved]=await tx.$queryRaw<{ciphertext:string}[]>`SELECT token_ciphertext AS ciphertext FROM trial_signup_registration WHERE id=${row.id}::uuid`;
    return saved?.ciphertext&&openPayoutCredentials(credentialScope,saved.ciphertext).tokenId===evidence.tokenId&&row.paymentId===evidence.paymentId&&
      row.authorizedAt===BigInt(evidence.authorizedAt)&&row.firstDebitFloor===BigInt(evidence.notBefore)?'already-recorded':'conflict';
   }
   if(row.state!=='READY')return 'conflict';
   const receipt='TRIAL-'+randomUUID().toUpperCase(),token=sealPayoutCredentials(credentialScope,{tokenId:evidence.tokenId});
   await tx.$executeRaw`UPDATE trial_signup_registration SET state='VERIFIED',payment_id=${evidence.paymentId},token_ciphertext=${token},
    authorized_at=${evidence.authorizedAt}::bigint,first_debit_floor=${evidence.notBefore}::bigint,trial_receipt=${receipt} WHERE id=${row.id}::uuid`;
   // An activation write failure rolls back proof and receipt as one unit. No payment request from this transaction.
   const {tenantId,ownerId,requestKey,gatewayRevision,plan,cycle,amountPaise}=row;
   await this.activate(tx,{tenantId,ownerId,requestKey,gatewayRevision,plan,cycle,amountPaise},evidence,receipt);
   return 'recorded';
  });
 }
}
