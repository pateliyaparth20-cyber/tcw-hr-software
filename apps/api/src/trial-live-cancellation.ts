import {ConflictException,NotFoundException} from '@nestjs/common';
import {Prisma} from '@prisma/client';
import {z} from 'zod';
import type {Database} from '../../../packages/database';
import {audit,type Context} from './context';
import {openPayoutCredentials} from './payout-connections';
import {assertFreshTrialOwner,requireTrialOwner} from './trial-onboarding';

const command=z.discriminatedUnion('action',[
 z.object({action:z.literal('CANCEL'),confirm:z.literal(true)}).strict(),
 z.object({action:z.literal('VERIFY')}).strict(),
]);
type Subject={registrationId:string;gatewayRevision:string;customerId:string;tokenId:string};
type Operation='READ'|'CANCEL';
export type TrialCancellationTransport=(revision:string,customerId:string,tokenId:string,operation:Operation)=>Promise<unknown>;
type Row={registrationId:string;tenantId:string;gatewayRevision:string;registration:unknown;ciphertext:string;requestedAt:Date|null;attemptedAt:Date|null;confirmedAt:Date|null};
const cust=/^cust_[A-Za-z0-9]{6,64}$/, token=/^token_[A-Za-z0-9]{6,64}$/;
const object=(value:unknown):Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
function parseToken(value:unknown,subject:Subject){
 const row=object(value);
 if(row.id!==subject.tokenId||row.method!=='upi'||(row.customer_id!==undefined&&row.customer_id!==subject.customerId))return null;
 return object(row.recurring_details).status;
}
const dto=(row:Row)=>row.confirmedAt?{state:'CANCELLED' as const}:row.requestedAt?{state:'CANCELLATION_PENDING' as const}:{state:'ACTIVE' as const};

/** Isolated integration only. Protect the mandate even if the new-signup switch is turned off. */
export class TrialLiveCancellation{
 constructor(private db:Database,private transport:TrialCancellationTransport){}
 private async owner(tx:Prisma.TransactionClient,ctx:Context,tid:string){
  const company=await tx.tenant.findUnique({where:{id:tid},select:{profile:true}});
  if(!company||object(company.profile).trialCheckoutLane!=='LIVE_PENDING')
   throw new NotFoundException('Trial AutoPay is not available for this workspace.');
  await assertFreshTrialOwner(tx,ctx,tid,company.profile);
 }
 private async read(tx:Prisma.TransactionClient,tid:string,ownerId:string){
  const [row]=await tx.$queryRaw<Row[]>`SELECT r.id AS "registrationId",r.tenant_id AS "tenantId",r.gateway_revision AS "gatewayRevision",
    r.registration,r.token_ciphertext AS ciphertext, c.requested_at AS "requestedAt",c.attempted_at AS "attemptedAt",c.confirmed_at AS "confirmedAt"
    FROM trial_signup_registration r LEFT JOIN trial_signup_cancellations c
      ON (r.id,r.tenant_id,r.gateway_revision)=(c.registration_id,c.tenant_id,c.gateway_revision)
    WHERE r.tenant_id=${tid}::uuid AND r.owner_id=${ownerId}::uuid AND r.state='VERIFIED'`;
  return row??null;
 }
 async status(ctx:Context){
  const tid=requireTrialOwner(ctx,ctx.companyProfile);
  const row=await this.db.$transaction(async tx=>{await this.owner(tx,ctx,tid);return this.read(tx,tid,ctx.user.id);});
  return row?dto(row):{state:'UNAVAILABLE' as const};
 }
 async update(ctx:Context,body:unknown){
  const input=command.parse(body),tid=requireTrialOwner(ctx,ctx.companyProfile);
  const row=await this.db.$transaction(async tx=>{
   // The collector takes this exact lock before a separate, fresh statement tests the fence.
   await tx.$queryRaw`SELECT id FROM tenants WHERE id=${tid}::uuid FOR UPDATE`;
   await this.owner(tx,ctx,tid);
   const current=await this.read(tx,tid,ctx.user.id);
   if(!current)throw new NotFoundException('No verified trial AutoPay mandate was found.');
   if(current.requestedAt||input.action==='VERIFY')return current;
   const [intent]=await tx.$queryRaw<{time:Date}[]>`INSERT INTO trial_signup_cancellations
     (registration_id,tenant_id,gateway_revision,requested_by)
     VALUES (${current.registrationId}::uuid,${tid}::uuid,${current.gatewayRevision}::uuid,${ctx.user.id}::uuid)
     RETURNING requested_at AS time`;
   await audit(tx,ctx,'TRIAL_AUTOPAY_CANCELLATION_REQUESTED','company',tid,undefined,{status:'CANCELLATION_PENDING'});
   return {...current,requestedAt:intent.time};
  },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted});
  if(!row.requestedAt||row.confirmedAt)return dto(row);
  const registration=object(row.registration),customerId=registration.customerId;
  if(registration.mode!=='LIVE'||registration.revision!==row.gatewayRevision||typeof customerId!=='string'||!cust.test(customerId))
   throw new ConflictException('Trial AutoPay needs manual reconciliation. Future automatic charges are blocked.');
  // Local blocking is committed first, so unavailable keys or an ambiguous response cannot release the collection fence.
  // The remote acknowledgment is never interpreted as final cancellation.
  try{
   const tokenId=openPayoutCredentials('TRIAL-REGISTRATION:'+row.gatewayRevision,row.ciphertext).tokenId;
   if(typeof tokenId!=='string'||!token.test(tokenId))return dto(row);
   const subject={registrationId:row.registrationId,gatewayRevision:row.gatewayRevision,customerId,tokenId};
   const request=(op:Operation)=>this.transport(subject.gatewayRevision,subject.customerId,subject.tokenId,op);
   let status=parseToken(await request('READ'),subject);
   if(input.action==='CANCEL'&&(status==='confirmed'||status==='paused')&&!row.attemptedAt){
    const claimed=await this.db.$executeRaw`UPDATE trial_signup_cancellations SET attempted_at=clock_timestamp()
      WHERE registration_id=${row.registrationId}::uuid AND tenant_id=${tid}::uuid AND gateway_revision=${row.gatewayRevision}::uuid
        AND attempted_at IS NULL AND confirmed_at IS NULL`;
    if(claimed===1){await request('CANCEL');status=parseToken(await request('READ'),subject);}
   }
   if(status==='cancelled'){
    return await this.db.$transaction(async tx=>{
     const changed=await tx.$executeRaw`UPDATE trial_signup_cancellations SET confirmed_at=clock_timestamp()
       WHERE registration_id=${row.registrationId}::uuid AND tenant_id=${tid}::uuid AND gateway_revision=${row.gatewayRevision}::uuid AND confirmed_at IS NULL`;
     if(changed)await audit(tx,ctx,'TRIAL_AUTOPAY_CANCELLATION_CONFIRMED','company',tid,undefined,{status:'CANCELLED'});
     return {state:'CANCELLED' as const};
    });
   }
  }catch{/* Unknown provider response: retain the blocking row and allow a read-only recheck. */}
  return dto(row);
 }
}
