import {BadRequestException,ConflictException,ForbiddenException,HttpException} from '@nestjs/common';
import {z} from 'zod';
import {digest,verifyPassword} from '../../../packages/auth';
import type {Database} from '../../../packages/database';
import {accountMobileAvailable,assertAccountEmailAvailable} from './contact-availability';
import type {Context} from './context';
import {SignupVerification,signupCodes} from './signup-verification';

type OnboardingUser={onboardingMobile?:string|null;registeredMobile?:string|null;verifiedEmail?:string|null;email:string};

export function roleOnboardingStage(user:OnboardingUser){
  if(!user.onboardingMobile)return null;
  return user.verifiedEmail===user.email&&user.registeredMobile===user.onboardingMobile?'password':'contacts';
}

export async function confirmUserCreator(db:Database,ctx:Context,password:string,action:'create'|'delete'='create'){
  if(ctx.session.proxyParentSessionId)throw new ForbiddenException(`Sign in to the company directly to ${action} a user.`);
  const key=digest('role-creator:'+ctx.user.id);
  const result=await db.$transaction(async tx=>{
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    const now=Date.now();
    const attempt=await tx.loginAttempt.findUnique({where:{key}});
    if(attempt?.lockedUntil&&+attempt.lockedUntil>now)return 'locked';
    const user=await tx.user.findUnique({where:{id:ctx.user.id},select:{active:true,passwordHash:true}});
    if(user?.active&&await verifyPassword(password,user.passwordHash)){
      await tx.loginAttempt.deleteMany({where:{key}});
      return 'allowed';
    }
    const failures=attempt&&now-+attempt.updatedAt<15*60000?attempt.failures+1:1;
    const lockedUntil=failures>=5?new Date(now+15*60000):null;
    const value={failures,lockedUntil};
    await tx.loginAttempt.upsert({where:{key},create:{key,...value},update:value});
    return lockedUntil?'locked':'incorrect';
  });
  if(result==='locked')throw new HttpException('Too many password attempts. Try again in 15 minutes.',429);
  if(result==='incorrect')throw new BadRequestException('Current password is incorrect.');
}

export class RoleOnboarding {
  constructor(private db:Database,private verification=new SignupVerification(db)){}

  async handle(ctx:Context,action:string|undefined,body:unknown){
    const user=ctx.user;
    if(ctx.session.proxyParentSessionId||roleOnboardingStage(user)!=='contacts')
      throw new ForbiddenException('This account does not need contact verification.');
    const email=String(user.email).toLowerCase(),phone=String(user.onboardingMobile);
    if(action==='request'){
      const {resend}=z.object({resend:z.boolean().default(false)}).strict().parse(body);
      const challenge=await this.verification.issueForAccount(user.id,email,phone,ctx.ip,resend);
      return {...challenge,emailHint:email[0]+'•••'+email.slice(email.indexOf('@')),phoneHint:phone.slice(0,3)+' •••• '+phone.slice(-3)};
    }
    if(action!=='confirm')throw new BadRequestException('Choose a verification action.');
    const challenge=await this.verification.verify(signupCodes.parse(body),email,phone,user.id);
    return this.db.$transaction(async tx=>{
      await assertAccountEmailAvailable(tx,email,{id:user.id,tenantId:ctx.tenantId});
      if(!await accountMobileAvailable(tx,phone,user.id))throw new ConflictException('This mobile number is already used by another account.');
      await this.verification.consume(tx,challenge);
      const saved=await tx.user.updateMany({
        where:{id:user.id,email,onboardingMobile:phone,active:true,passwordHash:user.passwordHash,registeredMobile:null,verifiedEmail:null},
        data:{registeredMobile:phone,verifiedEmail:email,mustChangePassword:true},
      });
      if(saved.count!==1)throw new ConflictException('Account details changed. Sign in again.');
      await tx.auditLog.create({data:{tenantId:ctx.tenantId,actorId:user.id,entity:'users',entityId:user.id,action:'ROLE_CONTACTS_VERIFIED',ip:ctx.ip}});
      return {verified:true};
    });
  }
}
