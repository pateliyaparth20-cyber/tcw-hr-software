import {ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {planModuleFeatures} from '../../../packages/plan-access';
import {pricedPlan} from '../../../packages/subscription-policy';
import type {Database} from '../../../packages/database';
import {audit,requirePermission,tenant,type Context} from './context';

const plan=z.enum(['STARTER','GROWTH','ENTERPRISE']);
const cycle=z.enum(['MONTHLY','YEARLY']);
const choices=z.object({selectedPlan:plan,cycle});
const state=z.discriminatedUnion('state',[
  z.object({state:z.literal('CHOOSE_PLAN')}),
  choices.extend({state:z.literal('WELCOME')}),
  choices.extend({state:z.literal('COMPLETE')}),
]);
const action=z.discriminatedUnion('action',[
  z.object({action:z.literal('SELECT_PLAN'),plan,cycle}).strict(),
  z.object({action:z.literal('ENTER_WORKSPACE')}).strict(),
]);
type TrialOnboarding=z.infer<typeof state>;

function object(value:unknown){
  return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
}

export function readTrialOnboarding(profile:unknown):TrialOnboarding|null {
  const marker=object(profile).trialOnboarding;
  if(marker===undefined||marker===null)return null;
  // A malformed persisted marker cannot accidentally remove the gate.
  const parsed=state.safeParse(marker);
  return parsed.success?parsed.data:{state:'CHOOSE_PLAN'};
}

export class TrialOnboardingRequired extends ForbiddenException{
  constructor(){super('Complete plan selection and the welcome screen before opening your workspace.');}
}

function requireTrialOwner(ctx:Context,profile:unknown){
  const tid=tenant(ctx);
  requirePermission(ctx,'company','EDIT');
  if(ctx.session.proxyParentSessionId||ctx.session.proxyGrant||ctx.user.employeeId||
     !['COMPANY_OWNER','HR_ADMIN'].includes(ctx.user.role.code)||
     object(profile).trialOnboardingOwnerId!==ctx.user.id)
    throw new ForbiddenException('Only the original signup account can complete trial setup.');
  return tid;
}

export async function trialOnboardingCatalog(db:Database,ctx:Context){
  const tenantId=requireTrialOwner(ctx,ctx.companyProfile);
  const [company,plans,payment]=await Promise.all([
    db.tenant.findUnique({where:{id:tenantId},select:{id:true,code:true,name:true,logo:true,status:true,plan:true,expiresAt:true,currency:true,profile:true}}),
    db.plan.findMany({where:{name:{in:plan.options}},orderBy:{monthlyPrice:'asc'}}),
    db.platformSetting.findUnique({where:{key:'billing-payment'},select:{value:true}}),
  ]);
  if(!company)throw new NotFoundException('Workspace not found.');
  const trialOnboarding=readTrialOnboarding(company.profile),paymentSettings=object(payment?.value);
  const gstPercent=Math.max(0,Math.min(100,Number(paymentSettings.gstPercent??process.env.PAYMENT_GST_PERCENT??18)));
  return {company:{...company,profile:{trialOnboarding}},plans:plans.map(p=>({...pricedPlan(p),moduleFeatures:planModuleFeatures(p.name)})),
    trialOnboarding,gstPercent,pricesIncludeGst:paymentSettings.pricesIncludeGst===true};

}

export async function updateTrialOnboarding(db:Database,ctx:Context,body:unknown){
  const tenantId=tenant(ctx),input=action.parse(body);
  return db.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM tenants WHERE id=${tenantId}::uuid FOR UPDATE`;
    const company=await tx.tenant.findUnique({where:{id:tenantId},select:{profile:true}});
    if(!company)throw new NotFoundException('Workspace not found.');
    const current=readTrialOnboarding(company.profile);
    if(!current)throw new NotFoundException('Trial setup is not required for this workspace.');
    requireTrialOwner(ctx,company.profile);
    const session=await tx.session.findFirst({
      where:{id:ctx.session.id,tenantId,userId:ctx.user.id,expiresAt:{gt:new Date()},proxyParentSessionId:null,proxyGrant:false},
      select:{user:{select:{id:true,active:true,tenantId:true,employeeId:true,role:{select:{code:true,scope:true,permissions:true}}}}},
    });
    if(!session?.user.active||session.user.tenantId!==tenantId)
      throw new ForbiddenException('Sign in again to complete trial setup.');
    requireTrialOwner({...ctx,user:session.user},company.profile);
    let next:TrialOnboarding;
    if(input.action==='SELECT_PLAN'){
      if(current.state==='COMPLETE')throw new ConflictException('Trial setup is already complete.');
      const catalogPlan=await tx.plan.findUnique({where:{name:input.plan}});
      if(!catalogPlan)throw new NotFoundException('This plan is no longer available.');
      const price=pricedPlan(catalogPlan),amount=input.cycle==='YEARLY'?price.yearlyPrice:price.monthlyPrice;
      if(typeof amount!=='number'||!Number.isFinite(amount)||amount<=0)
        throw new ConflictException('This billing cycle is not available for the selected plan. Choose another cycle or plan.');
      next={state:'WELCOME',selectedPlan:input.plan,cycle:input.cycle};
      if(current.state==='WELCOME'&&current.selectedPlan===next.selectedPlan&&current.cycle===next.cycle)return {trialOnboarding:current};
    }else{
      if(current.state==='COMPLETE')return {trialOnboarding:current};
      if(current.state!=='WELCOME')throw new ConflictException('Choose a plan before entering the workspace.');
      next={...current,state:'COMPLETE'};
    }
    const profile={...object(company.profile),trialOnboarding:next} as Prisma.InputJsonObject;
    await tx.tenant.update({where:{id:tenantId},data:{profile}});
    await audit(tx,ctx,input.action==='SELECT_PLAN'?'TRIAL_ONBOARDING_PLAN_SELECTED':'TRIAL_ONBOARDING_COMPLETED','company',tenantId,current,next);
    return {trialOnboarding:next};
  });
}
