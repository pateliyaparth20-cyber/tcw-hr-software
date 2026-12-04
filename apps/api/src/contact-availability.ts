import {ConflictException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';

type ContactOwner={id?:string;tenantId?:string|null};

export async function accountEmailAvailable(tx:Prisma.TransactionClient,email:string,owner:ContactOwner={}){
  const emailLock='account-email:'+email.toLowerCase();
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${emailLock}, 0))`;
  const duplicate=await tx.user.findFirst({
    where:{...(owner.id?{id:{not:owner.id}}:{}),OR:[
      {verifiedEmail:email.toLowerCase()},
      {onboardingMobile:{not:null},email:{equals:email,mode:'insensitive'}},
      ...(owner.tenantId===undefined?[]:[{tenantId:owner.tenantId,email:{equals:email,mode:'insensitive' as const}}]),
    ]},
    select:{id:true},
  });
  return !duplicate;
}

export async function assertAccountEmailAvailable(tx:Prisma.TransactionClient,email:string,owner?:ContactOwner){
  if(!await accountEmailAvailable(tx,email,owner))throw new ConflictException('Another account already uses this email address.');
}

export async function accountMobileAvailable(tx:Prisma.TransactionClient,mobile:string,userId?:string){
  const mobileLock='account-mobile:'+mobile;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${mobileLock}, 0))`;
  return !await tx.user.findFirst({
    where:{OR:[{registeredMobile:mobile},{onboardingMobile:mobile}],...(userId?{id:{not:userId}}:{})},select:{id:true},
  });
}

export async function assertSignupContactAvailability(tx:Prisma.TransactionClient,email:string,mobile:string|null){
  if(!await accountEmailAvailable(tx,email)||(mobile&&!await accountMobileAvailable(tx,mobile)))
    throw new ConflictException('Use an email address and mobile number available for a new account.');
}
