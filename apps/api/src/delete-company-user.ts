import {BadRequestException,ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import type {Database} from '../../../packages/database';
import {hasPermission,restrictedRoles} from '../../../packages/permissions';
import {id} from '../../../packages/validation';
import {audit,type Context,requirePermission,tenant} from './context';
import {confirmUserCreator} from './role-onboarding';

const confirmationInput=z.object({
  confirmation:z.string().trim().min(1).max(320),
  currentPassword:z.string().min(1).max(128),
}).strict();

// Signup and sign-in normalize founders to HR_ADMIN; the oldest tenant user
// remains the account that started the company, regardless of its current role.
export async function findCompanyFounder(db:Pick<Database,'user'>,tenantId:string){
  return db.user.findFirst({where:{tenantId},orderBy:[{createdAt:'asc'},{id:'asc'}],select:{id:true}});
}

export async function deleteCompanyUser(db:Database,ctx:Context,recordId:string|undefined,body:unknown){
  const tenantId=tenant(ctx);
  requirePermission(ctx,'users','MANAGE');
  if(ctx.session.proxyParentSessionId||ctx.session.proxyGrant)
    throw new ForbiddenException('Sign in to the company directly to delete a user.');
  if(!recordId)throw new BadRequestException('Select a user to delete.');
  const userId=id.parse(recordId);
  if(userId===ctx.user.id)throw new ForbiddenException('You cannot delete your own account.');
  const input=confirmationInput.parse(body);
  await confirmUserCreator(db,ctx,input.currentPassword,'delete');

  return db.$transaction(async tx=>{
    // Recheck live session and permissions instead of trusting the request's original snapshot.
    const session=await tx.session.findFirst({
      where:{id:ctx.session.id,tenantId,userId:ctx.user.id,expiresAt:{gt:new Date()},proxyParentSessionId:null,proxyGrant:false},
      select:{user:{select:{active:true,tenantId:true,role:{select:{scope:true,permissions:true}}}}},
    });
    const actor=session?.user;
    if(!actor?.active||actor.tenantId!==tenantId||actor.role.scope!=='TENANT'||!hasPermission(actor.role.permissions,'users','MANAGE'))
      throw new ForbiddenException('You no longer have permission to delete this user.');
    const target=await tx.user.findFirst({
      where:{id:userId,tenantId},
      select:{email:true,loginId:true,active:true,employeeId:true,roleId:true,updatedAt:true,role:{select:{code:true,scope:true}}},
    });
    if(!target||target.role.scope!=='TENANT')throw new NotFoundException('User not found.');
    if(target.role.code==='COMPANY_OWNER'||(await findCompanyFounder(tx,tenantId))?.id===userId)throw new ForbiddenException('Company owner accounts cannot be deleted.');
    if(target.employeeId||restrictedRoles.has(target.role.code))
      throw new ForbiddenException('Manage this account from People → Employee App Access.');
    if(input.confirmation!==(target.loginId||target.email))
      throw new BadRequestException('Enter the exact login ID or email shown for this account.');

    // This conditional write prevents a stale confirmation if the target is edited mid-request.
    // The foreign keys cascade sessions, verification challenges and personal report preferences.
    const deletion=await tx.user.deleteMany({where:{
      id:userId,tenantId,employeeId:null,roleId:target.roleId,updatedAt:target.updatedAt,
      loginId:target.loginId,email:target.email,
    }});
    if(deletion.count!==1)throw new ConflictException('The user changed. Refresh and try again.');
    await tx.userSecurity.deleteMany({where:{userId}});
    await tx.passwordReset.deleteMany({where:{tenantId,userId}});
    await tx.pushSubscription.deleteMany({where:{tenantId,userId}});
    // Do not send a pending welcome email with credentials for an account that no longer exists.
    await tx.outbox.deleteMany({where:{
      tenantId,kind:'EMAIL',sentAt:null,
      AND:[{payload:{path:['type'],equals:'HR_USER_LOGIN'}},{payload:{path:['to'],equals:target.email}}],
    }});
    await audit(tx,ctx,'USER_DELETED','users',userId,{role:target.role.code,active:target.active},{permanent:true});
    return {ok:true,deleted:true,id:userId};
  },{isolationLevel:'Serializable'});
}
