import {TrialLiveCancellation} from './trial-live-cancellation';
import {TrialLiveSignupRoute} from './trial-live-signup-route';
import {ServiceUnavailableException} from '@nestjs/common';
import type {Database} from '../../../packages/database';
import {SubscriptionGateway} from './subscription-gateway';
import {TrialLiveRegistrationStore} from './trial-live-registration-store';
import {TrialLiveSignupCheckout} from './trial-live-signup-checkout';
import {trialRegistrationWebhook} from './trial-registration-webhook';

type Activate=ConstructorParameters<typeof TrialLiveRegistrationStore>[1];

/**
 * Staged assembly. Do not install in the live API until the signup lane, status/recovery,
 * cancellation, and collection worker are collectively ready. No network I/O on assembly.
 */
export function createTrialLiveRegistrationLane(db:Database,activate:Activate,overrides:{transport?:typeof fetch;clock?:()=>number}={}){
 const store=new TrialLiveRegistrationStore(db,activate);
 const gateway:SubscriptionGateway=new SubscriptionGateway(db,overrides.transport,
  trialRegistrationWebhook(store,revision=>gateway.bindLiveTrialRegistration(revision),overrides.clock));
 const checkout=new TrialLiveSignupCheckout(db,store,async()=>{
  const c=await gateway.config(),revision=c.revisions?.LIVE;
  if(c.mode!=='LIVE'||typeof revision!=='string')
   throw new ServiceUnavailableException('The live trial gateway is not available. No checkout was requested.');
  return {revision,transport:await gateway.bindLiveTrialRegistration(revision)};
 },overrides.clock);
 const route=new TrialLiveSignupRoute(db,store,checkout,revision=>gateway.bindLiveTrialRegistration(revision),overrides.clock);
 const cancellation=new TrialLiveCancellation(db,(...args)=>gateway.trialCancellation(...args));
 return {gateway,checkout,route,cancellation};
}
