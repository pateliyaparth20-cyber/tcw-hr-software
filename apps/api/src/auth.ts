import {planAllowsResource} from '../../../packages/plan-access';
import type {Tenant} from '@prisma/client';
import {setTimeout as wait} from 'node:timers/promises';
import {roleOnboardingStage} from './role-onboarding';
import {assertSignupContactAvailability} from './contact-availability';
import {verifySecondFactor} from './two-factor';
import { BadRequestException, ForbiddenException, UnauthorizedException, HttpException, ConflictException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {allocateShortLoginId,temporaryPassword8} from './identifiers';
import type { Database } from '../../../packages/database';
import { digest, hashPassword, token, verifyPassword } from '../../../packages/auth';
import { loginSchema, password } from '../../../packages/validation';
import {sessionCookieName,platform,requirePermission,EmployeePlanExpiredException} from './context';
import {employeePlanExpired} from '../../../packages/billing-access';
import type { Context } from './context';
import {syncCompanyAccess} from './billing';
import {SignupVerification,signupCodes,signupEmail,signupPhone,signupVerificationStatus} from './signup-verification';
import {queueSignupWhatsAppWelcome} from './whatsapp-email-notices';
const dummyHash=hashPassword('unusable-dummy-password');
const maxEmailLoginCandidates=20;
function companyLoginAllowed(company:Pick<Tenant,'status'|'profile'>){
  return company.status!=='ARCHIVED'&&!(company.status==='SUSPENDED'&&(company.profile as {suspensionReason?:string}|null)?.suspensionReason!=='BILLING');
}
export class AuthService {
  constructor(private db:Database,private signupVerification=new SignupVerification(db)){}
  publicUser(user:any){const localTest=process.env.NODE_ENV!=='production'&&process.env.LOCAL_TEST_MODE==='true';const legacyOwner=user.role?.code==='COMPANY_OWNER';return {id:user.id,name:user.name,email:user.email,emailVerified:typeof user.verifiedEmail==='string'&&user.verifiedEmail===user.email?.toLowerCase(),registeredMobile:user.registeredMobile??null,avatar:user.avatar??null,loginId:user.loginId,tenantId:user.tenantId,employeeId:user.employeeId,mustChangePassword:localTest?false:user.mustChangePassword,role:legacyOwner?'HR_ADMIN':user.role.code,roleName:legacyOwner?'HR Admin':user.role.name,scope:user.role.scope,...(roleOnboardingStage(user)?{roleOnboarding:roleOnboardingStage(user)}:{}),permissions:roleOnboardingStage(user)?[]:user.role.permissions,createdAt:user.createdAt?.toISOString?.()??user.createdAt??null};}
  private async setSession(user:any,req:Request,res:Response,remember:boolean,company:Tenant|null){
    const raw=token(),csrf=token();
    const expiresAt=new Date(Date.now()+(remember?30:1)*86400000);
    await this.db.session.create({data:{tenantId:user.tenantId,userId:user.id,tokenHash:digest(raw),csrf,expiresAt,userAgent:String(req.headers['user-agent']??'').slice(0,300),ip:req.ip??''}});
    const cookieName=sessionCookieName(user.role.scope);
    // Local/LAN development is HTTP, so never emit Secure cookies outside production.
    // Production startup already requires COOKIE_SECURE=true and HTTPS.
    const secureCookie=process.env.NODE_ENV==='production';
    const cookieOptions={httpOnly:true,secure:secureCookie,sameSite:'lax' as const,path:'/'};
    res.cookie(cookieName,raw,{...cookieOptions,...(remember?{expires:expiresAt}:{})});
    const legacyNames=user.role.scope==='PLATFORM'?['peopleos_session','tcw_admin_session']:['peopleos_session','tcw_hr_session'];
    for(const legacy of legacyNames)res.clearCookie(legacy,{path:'/'});
    const identity=this.publicUser(user);
    if(company)identity.permissions=identity.permissions.filter((permission:string)=>planAllowsResource(company.plan,permission.split(':')[0]));
    const workspace=identity.roleOnboarding&&company?{id:company.id,name:company.name,code:company.code,logo:company.logo,status:company.status,expiresAt:company.expiresAt}:company;
    return {user:identity,csrf,company:workspace,sessionExpiresAt:expiresAt.toISOString(),...(process.env.NODE_ENV==='production'?{}:{localSessionToken:raw})};
  }
  async startProxy(ctx:Context,body:unknown){
    platform(ctx);requirePermission(ctx,'tenants','VIEW');
    if(ctx.user.role.code!=='SUPER_ADMIN')throw new ForbiddenException('Proxy login requires Super Admin.');
    const {tenantId}=z.object({tenantId:z.string().uuid()}).strict().parse(body);
    const company=await this.db.tenant.findUnique({where:{id:tenantId}});
    if(!company||company.status==='ARCHIVED')throw new BadRequestException('This company is unavailable.');
    const grant=token();
    await this.db.session.create({data:{tenantId,userId:ctx.user.id,proxyParentSessionId:ctx.session.id,proxyGrant:true,tokenHash:digest(grant),csrf:token(),expiresAt:new Date(Date.now()+60000),userAgent:'Proxy login handoff',ip:ctx.ip}});
    const url=new URL('/proxy-login',process.env.WEB_URL??'http://localhost:3000');
    return {grant,url:url.toString()};
  }
  async claimProxy(body:unknown,req:Request,res:Response){
    const {grant}=z.object({grant:z.string().min(32).max(128)}).strict().parse(body);
    const raw=token(),csrf=token(),now=new Date();
    const result=await this.db.$transaction(async tx=>{
      const row=await tx.session.findUnique({where:{tokenHash:digest(grant)}});
      if(!row?.proxyGrant||!row.proxyParentSessionId||!row.tenantId||row.expiresAt<=now)throw new UnauthorizedException('Proxy link expired or already used. Open the company again from Super Admin.');
      const parent=await tx.session.findUnique({where:{id:row.proxyParentSessionId},include:{user:{include:{role:true}}}});
      if(!parent||parent.proxyParentSessionId||parent.expiresAt<=now||!parent.user.active||parent.userId!==row.userId||parent.user.role.code!=='SUPER_ADMIN'||parent.user.role.scope!=='PLATFORM')throw new UnauthorizedException('Super Admin session has ended.');
      const company=await tx.tenant.findUnique({where:{id:row.tenantId}});
      if(!company||company.status==='ARCHIVED'||company.status==='SUSPENDED'&&(company.profile as any)?.suspensionReason!=='BILLING')throw new ForbiddenException('This company is unavailable or suspended.');
      if((await tx.session.deleteMany({where:{id:row.id,proxyGrant:true,expiresAt:{gt:now}}})).count!==1)throw new UnauthorizedException('Proxy link was already used.');
      const expiresAt=new Date(Math.min(parent.expiresAt.getTime(),Date.now()+30*60000));
      await tx.session.create({data:{tenantId:row.tenantId,userId:parent.userId,proxyParentSessionId:parent.id,proxyGrant:false,tokenHash:digest(raw),csrf,expiresAt,userAgent:String(req.headers['user-agent']??'').slice(0,300),ip:req.ip??''}});
      await tx.auditLog.create({data:{tenantId:row.tenantId,actorId:parent.userId,action:'PROXY_LOGIN_STARTED',entity:'auth',entityId:row.tenantId,after:{companyCode:company.code,expiresAt:expiresAt.toISOString()},ip:req.ip}});
      return {expiresAt};
    });
    res.cookie(sessionCookieName('TENANT'),raw,{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',path:'/',expires:result.expiresAt});
    return {ok:true};
  }
  async login(body:unknown,req:Request,res:Response){
    const input=loginSchema.parse(body);
    const scope=input.scope??(input.companyCode?'TENANT':'PLATFORM');
    const emailOnly=!!input.scope&&!input.companyCode;
    const key=digest(`${req.ip}:${input.companyCode?.toUpperCase()??(emailOnly?'EMAIL-'+scope:'PLATFORM')}:${input.email}`);
    const attempt=await this.db.loginAttempt.findUnique({where:{key}});
    if(attempt?.lockedUntil&&attempt.lockedUntil>new Date())throw new HttpException('Too many attempts. Try again in 15 minutes.',429);
    let company=input.companyCode?await this.db.tenant.findUnique({where:{code:input.companyCode.toUpperCase()}}):null;
    let employeeLoginId:string|null=null;
    if(company){
      const employee=await this.db.employee.findFirst({where:{tenantId:company.id,deletedAt:null,employeeCode:{equals:input.email,mode:'insensitive'}},select:{id:true}});
      employeeLoginId=employee?.id??null;
      if(!employeeLoginId){const digits=input.email.replace(/\D/g,'');if(digits.length>=10){const matches=await this.db.employee.findMany({where:{tenantId:company.id,deletedAt:null,phone:{contains:digits.slice(-10)}},select:{id:true},take:2});if(matches.length===1)employeeLoginId=matches[0].id;}}
    }
    const candidates=input.companyCode&&!company?[]:await this.db.user.findMany({
      where:{
        tenantId:scope==='PLATFORM'?null:(company?.id??input.workspaceId??{not:null}),
        role:{scope},
        ...(emailOnly?{active:true,email:{equals:input.email,mode:'insensitive'}}:{
          OR:[{email:input.email.toLowerCase()},{loginId:input.email.toUpperCase()},...(employeeLoginId?[{employeeId:employeeLoginId}]:[])],
        }),
      },
      include:{role:true},orderBy:{updatedAt:'desc'},...(emailOnly?{take:maxEmailLoginCandidates+1}:{}),
    });
    const matches:typeof candidates=[];
    if(candidates.length&&(!emailOnly||candidates.length<=maxEmailLoginCandidates)){
      for(const candidate of candidates){
        if(candidate.active&&await verifyPassword(input.password,candidate.passwordHash)){
          matches.push(candidate);
          if(!emailOnly)break;
        }
      }
    }else await verifyPassword(input.password,await dummyHash);

    let user=matches.at(0);
    if(emailOnly&&scope==='PLATFORM'&&matches.length>1)user=undefined;
    if(emailOnly&&scope==='TENANT'&&matches.length){
      const companies=await this.db.tenant.findMany({
        where:{id:{in:[...new Set(matches.flatMap(candidate=>candidate.tenantId?[candidate.tenantId]:[]))]}},
        orderBy:[{name:'asc'},{id:'asc'}],
      });
      const eligible=companies.flatMap(workspace=>{
        if(!companyLoginAllowed(workspace))return [];
        const accounts=matches.filter(candidate=>candidate.tenantId===workspace.id);
        return accounts.length===1?[{workspace,user:accounts[0]}]:[];
      });
      if(eligible.length>1){
        // Possession of the password only reveals the matched workspace names. A
        // selection is not authentication: the selected password and 2FA are rechecked.
        return {workspaceSelectionRequired:true,workspaces:eligible.map(({workspace})=>({id:workspace.id,name:workspace.name}))};
      }
      const selected=eligible.at(0);
      company=selected?.workspace??null;
      user=selected?.user;
    }
    if(!user){
      const row=await this.db.loginAttempt.upsert({where:{key},create:{key,failures:1},update:{failures:{increment:1}}});
      if(row.failures>=5)await this.db.loginAttempt.update({where:{key},data:{lockedUntil:new Date(Date.now()+15*60000),failures:0}});
      await this.db.auditLog.create({data:{tenantId:company?.id,action:'LOGIN_FAILED',entity:'auth',ip:req.ip}});
      if(emailOnly)throw new UnauthorizedException('Could not sign in with this email and password.');
      if(input.companyCode&&!company)throw new UnauthorizedException('Company Code not found. Check the code provided by your HR team.');
      if(!candidates.length)throw new UnauthorizedException(input.companyCode?'User ID, email or phone number not found in this company. Check your Company Code and sign-in details.':'Admin User ID or email not found. Check your administrator sign-in details.');
      if(!candidates.some(candidate=>candidate.active))throw new ForbiddenException('This user account is disabled. Contact your HR team or administrator.');
      throw new UnauthorizedException('Incorrect password. Try again or use Forgot password to reset it.');
    }
    if(company){await syncCompanyAccess(this.db,company.id);company=await this.db.tenant.findUnique({where:{id:company.id}});}
    if(scope==='TENANT'&&!company)throw new UnauthorizedException('This company is unavailable.');
    if(company&&company.status==='ARCHIVED')throw new ForbiddenException('This company account has been archived. Contact your software administrator.');
    if(company&&company.status==='SUSPENDED'&&(company.profile as any)?.suspensionReason!=='BILLING')throw new ForbiddenException('This company is suspended. Contact your software administrator.');
    if(company&&user.role?.code==='COMPANY_OWNER'){
      const hrRole=await this.db.role.findUnique({where:{code:'HR_ADMIN'}});
      if(hrRole){
        const beforeRole=user.role.code;
        user=await this.db.user.update({where:{id:user.id},data:{roleId:hrRole.id},include:{role:true}});
        await this.db.auditLog.create({data:{tenantId:user.tenantId,actorId:user.id,action:'LEGACY_SIGNUP_ROLE_MIGRATED',entity:'users',entityId:user.id,before:{role:beforeRole},after:{role:'HR_ADMIN'},ip:req.ip}});
      }
    }
    if(employeePlanExpired(user.role.code,company))throw new EmployeePlanExpiredException();
    const security=await this.db.userSecurity.findUnique({where:{userId:user.id},select:{enabled:true}});
    if(security?.enabled){if(!input.twoFactorCode)return {twoFactorRequired:true};await verifySecondFactor(this.db,user.id,input.twoFactorCode);}
    await this.db.loginAttempt.deleteMany({where:{key}});
    await this.db.auditLog.create({data:{tenantId:user.tenantId,actorId:user.id,action:'LOGIN_SUCCEEDED',entity:'auth',ip:req.ip}});
    return this.setSession(user,req,res,input.remember,company);
  }
  async signup(body:unknown,req:Request,res:Response){
    if(process.env.PUBLIC_SIGNUP_ENABLED==='false')throw new ForbiddenException('Public signup is currently disabled. Contact TCW HR Software sales.');
    const input=z.object({companyName:z.string().trim().min(2).max(200),ownerName:z.string().trim().min(2).max(200),ownerEmail:signupEmail,phone:z.string().trim().min(7).max(30),plan:z.enum(['STARTER','GROWTH','ENTERPRISE']).default('STARTER'),acceptTerms:z.literal(true),contactConsent:z.literal(true),whatsappConsent:z.literal(true).optional(),whatsappWelcomeConsent:z.literal(true).optional(),password:password.optional(),verification:signupCodes.optional()}).strict().parse(body);
    const verificationRequired=signupVerificationStatus().required;
    if((verificationRequired||input.password)&&!input.verification)throw new BadRequestException('Verify your email and WhatsApp number before creating the workspace.');
    const normalizedPhone=input.verification?signupPhone.parse(input.phone):input.phone;
    const accountMobile=signupPhone.safeParse(normalizedPhone);
    const verifiedId=input.verification?await this.signupVerification.verify(input.verification,input.ownerEmail,normalizedPhone):null;
    // Keep pending-only signup confined to preview until exact-amount AutoPay is verified.
    const pending=process.env.NODE_ENV!=='production'&&process.env.TRIAL_SUBSCRIPTION_PENDING_PREVIEW==='true';
    if(pending&&!verifiedId)throw new BadRequestException('Verify your email and WhatsApp number before creating the workspace.');
    const whatsappPhone=input.whatsappConsent&&verifiedId?normalizedPhone:null;
    const throttleKey=digest(`public-signup:${req.ip??'unknown'}`),recent=await this.db.loginAttempt.findUnique({where:{key:throttleKey}});
    if(recent&&recent.updatedAt>new Date(Date.now()-30000))throw new HttpException('Please wait a moment before creating another trial.',429);
    const role=await this.db.role.findUnique({where:{code:'HR_ADMIN'}});if(!role)throw new BadRequestException('Platform roles are not initialized. Run the production seed first.');
    const plan=await this.db.plan.findUnique({where:{name:input.plan}});
    let code='';for(let i=0;i<30;i++){const candidate=`TCW-${String(Math.floor(100000+Math.random()*900000))}`;if(!await this.db.tenant.findUnique({where:{code:candidate}})){code=candidate;break;}}
    if(!code)throw new ConflictException('Unable to allocate a company code. Please try again.');
    const trialDays=Math.max(1,Math.min(30,Number(process.env.TRIAL_DAYS??3)||3)),trialEndsAt=new Date(Date.now()+trialDays*86400000),temporaryPassword=input.password?null:temporaryPassword8(),passwordHash=await hashPassword(input.password??temporaryPassword!);
    const whatsappNotificationConsentAt=whatsappPhone?new Date():null;
    const created=await this.db.$transaction(async tx=>{
      await assertSignupContactAvailability(tx,input.ownerEmail,accountMobile.success?accountMobile.data:null);
      if(verifiedId)await this.signupVerification.consume(tx,verifiedId);
      const company=await tx.tenant.create({data:{name:input.companyName,code,status:pending?'EXPIRED':'TRIAL',plan:input.plan,employeeLimit:plan?.employeeLimit??25,expiresAt:pending?null:trialEndsAt,profile:{trialDays,...(pending?{trialSubscriptionPending:true}:{trialStartedAt:new Date().toISOString(),trialOriginalEndsAt:trialEndsAt.toISOString(),trialFollowupStatus:'PENDING',trialNextFollowupAt:trialEndsAt.toISOString()}),signupSource:'SELF_SERVICE',primarySignupRole:'HR_ADMIN',ownerPhone:normalizedPhone,...(verifiedId?{signupContactsVerifiedAt:new Date().toISOString()}:{}),contactConsentAt:new Date().toISOString(),contactConsent:'TRIAL_FOLLOW_UP'}}});
      const loginId=await allocateShortLoginId(tx as unknown as Database,company.id);
      const user=await tx.user.create({data:{tenantId:company.id,name:input.ownerName,email:input.ownerEmail,loginId,passwordHash,roleId:role.id,mustChangePassword:!input.password,...(verifiedId?{verifiedEmail:input.ownerEmail,registeredMobile:normalizedPhone}:{}),...(whatsappPhone?{whatsappNotificationPhone:whatsappPhone,whatsappNotificationConsentAt}: {})},include:{role:true}});
      await tx.leaveType.createMany({data:[{tenantId:company.id,name:'Annual leave',annualDays:12},{tenantId:company.id,name:'Sick leave',annualDays:6},{tenantId:company.id,name:'Casual leave',annualDays:6}]});
      if(!pending)await tx.notification.create({data:{tenantId:company.id,userId:user.id,title:'Welcome to TCW HR Software',message:`Your ${trialDays}-day ${input.plan.toLowerCase()} trial is active until ${trialEndsAt.toISOString().slice(0,10)}. Start by adding your company profile, employees and attendance rules.`}});
      const loginUrl=new URL('/login',process.env.WEB_URL??'http://localhost:3000');
      const whatsappWelcomeQueued=!!input.whatsappWelcomeConsent&&await queueSignupWhatsAppWelcome(tx,user);
      if(input.password){
        const welcomeUrl=new URL('/login',process.env.WEB_URL??'http://localhost:3000');
        await tx.outbox.create({data:{tenantId:company.id,kind:'EMAIL',payload:{type:'SIGNUP_ACCOUNT_READY',to:input.ownerEmail,subject:'Your TCW HR Software Account Is Ready',loginUrl:welcomeUrl.toString(),text:`Welcome to TCW HR Software. Sign in using the email address and password you chose. ${pending?'Choose a plan and approve AutoPay to start your trial.':'Open Subscription to review your trial plan.'}
${welcomeUrl.toString()}`}}});
      }else await tx.outbox.create({data:{tenantId:company.id,kind:'EMAIL',payload:{type:'TRIAL_CREDENTIALS',...(whatsappWelcomeQueued?{whatsappWelcomeQueued:true}:{}),to:input.ownerEmail,subject:pending?'Your TCW HR Software account is ready':'Your TCW HR Software trial is ready',company:input.companyName,companyCode:code,loginId,tempPassword:temporaryPassword,loginUrl:loginUrl.toString(),trialDays,trialEndsAt:pending?null:trialEndsAt.toISOString(),trialPending:pending,ownerName:input.ownerName,accountRole:'HR Admin',text:`Welcome to TCW HR Software. Company: ${input.companyName}. Company Code: ${code}. Login ID: ${loginId}. Sign in at ${loginUrl.toString()} using this temporary password: ${temporaryPassword}. You will be asked to set your own password after the first sign-in. ${pending?'Choose a subscription plan and approve AutoPay to start your trial.':`Your ${trialDays}-day trial ends on ${trialEndsAt.toISOString().slice(0,10)}.`}`}}});
      if(!input.password&&!pending&&String(process.env.SMS_PROVIDER??'').trim())await tx.outbox.create({data:{tenantId:company.id,kind:'SMS',payload:{to:input.phone,template:'LOGIN_READY',company:input.companyName,companyCode:code,loginId,tempPassword:temporaryPassword,loginUrl:loginUrl.toString(),text:`TCW HR: ${input.companyName} is ready. Company Code ${code}, User ID ${loginId}, Temp Password ${temporaryPassword}. Change it after first sign-in. Login: ${loginUrl.toString()}`}}});
      await tx.lead.create({data:{company:input.companyName,contactName:input.ownerName,email:input.ownerEmail,phone:input.phone,stage:'DEMO',value:0,nextFollowup:pending?null:trialEndsAt,notes:pending?`Subscription setup pending · ${code}`:`Self-service ${trialDays}-day trial signup · ${code}`}});
      await tx.auditLog.create({data:{tenantId:null,action:'PUBLIC_TRIAL_SIGNUP',entity:'tenants',entityId:company.id,after:{companyCode:code,companyName:input.companyName,ownerEmail:input.ownerEmail,ownerPhone:input.phone,plan:input.plan,contactConsent:true},ip:req.ip}});
      return {company,user,loginId};
    });
    await this.db.loginAttempt.upsert({where:{key:throttleKey},create:{key:throttleKey,failures:0},update:{failures:0,lockedUntil:null}});
    if((pending||input.password)&&verifiedId)return {...await this.setSession(created.user,req,res,false,created.company),subscriptionSetupRequired:pending,credentialsDelivery:'EMAIL',email:input.ownerEmail,trialEndsAt:pending?null:trialEndsAt};
    return {company:{id:created.company.id,name:created.company.name,status:created.company.status,plan:created.company.plan},trialEndsAt,email:input.ownerEmail,credentialsDelivery:'EMAIL'};
  }
  async logout(ctx:Context,res:Response){if(ctx.session.proxyParentSessionId)await this.db.auditLog.create({data:{tenantId:ctx.tenantId,actorId:ctx.user.id,action:"PROXY_LOGIN_ENDED",entity:"auth",ip:ctx.ip}});await this.db.session.deleteMany({where:{id:ctx.session.id,userId:ctx.user.id}});const names=ctx.user.role.scope==='PLATFORM'?[sessionCookieName('PLATFORM'),'tcw_admin_session','peopleos_session']:[sessionCookieName('TENANT'),'tcw_hr_session','peopleos_session'];for(const name of names)res.clearCookie(name,{path:'/'});return {ok:true};}
  async forgot(body:unknown,req:Request){
    const companyCode=z.string().trim().toUpperCase().min(3).max(60).regex(/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/,'Enter a valid Company Code.');
    const input=z.object({
      scope:z.enum(['TENANT','PLATFORM']).optional(),
      email:z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address.')),
      companyCode:companyCode.optional(),
    }).strict().superRefine((value,ctx)=>{
      if(value.scope==='PLATFORM'&&value.companyCode)ctx.addIssue({code:'custom',path:['companyCode'],message:'Use the company recovery page for a Company Code.'});
    }).parse(body);
    const key=digest('password-recovery:'+ (req.ip??'unknown'));
    await this.db.$transaction(async tx=>{
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      const now=new Date();
      const previous=await tx.loginAttempt.findUnique({where:{key}});
      if(previous?.lockedUntil&&previous.lockedUntil>now)throw new HttpException('Too many recovery requests. Try again later.',429);
      const failures=previous&&+now-+previous.updatedAt<15*60000?previous.failures+1:1;
      const lockedUntil=failures>=10?new Date(+now+15*60000):null;
      await tx.loginAttempt.upsert({where:{key},create:{key,failures,lockedUntil},update:{failures,lockedUntil}});
    });
    const start=Date.now();
    const result={message:'If this email matches an active account, a password reset link will arrive by email.'};
    // No workspace details or account count ever appear in the response. Reset
    // links are individually bound to each account and sent to the stored mailbox.
    const scope=input.scope??(input.companyCode?'TENANT':'PLATFORM');
    const company=input.companyCode?await this.db.tenant.findUnique({where:{code:input.companyCode}}):null;
    if(!input.companyCode||company&&companyLoginAllowed(company)){
      const found=await this.db.user.findMany({
        where:{email:{equals:input.email,mode:'insensitive'},tenantId:scope==='PLATFORM'?null:(company?.id??{not:null}),active:true,role:{scope}},
        select:{id:true,tenantId:true,email:true},orderBy:{id:'asc'},take:maxEmailLoginCandidates+1,
      });
      const workspaces=scope==='TENANT'?await this.db.tenant.findMany({
        where:{id:{in:found.flatMap(user=>user.tenantId?[user.tenantId]:[])}},
        select:{id:true,name:true,code:true,status:true,profile:true},
      }):[];
      if(found.length<=maxEmailLoginCandidates)for(const user of found){
        const workspace=workspaces.find(item=>item.id===user.tenantId);
        if(scope==='TENANT'&&(!workspace||!companyLoginAllowed(workspace)))continue;
        await this.db.$transaction(async tx=>{
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'password-recovery-user:'+user.id}, 0))`;
          const current=await tx.user.findFirst({where:{id:user.id,active:true,tenantId:user.tenantId,email:user.email,role:{scope}},
            select:{id:true}});
          if(!current)return;
          const recent=await tx.passwordReset.findFirst({where:{userId:user.id,expiresAt:{gt:new Date(Date.now()+9*60000)}}});
          if(recent)return;
          const raw=token();
          const url=new URL(user.tenantId?'/reset-password':'/admin-reset-password',user.tenantId?process.env.WEB_URL??'http://localhost:3000':process.env.ADMIN_URL??'http://localhost:3001');
          url.searchParams.set('token',raw);
          await tx.passwordReset.deleteMany({where:{userId:user.id,usedAt:null}});
          await tx.passwordReset.create({data:{tenantId:user.tenantId,userId:user.id,tokenHash:digest(raw),expiresAt:new Date(Date.now()+10*60000)}});
          const account=workspace?workspace.name+' ('+workspace.code+')':'Super Admin';
          // Strip header control characters from the human-readable email subject.
          const subjectAccount=account.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,120);
          await tx.outbox.create({data:{tenantId:user.tenantId,kind:'EMAIL',payload:{
            type:'PASSWORD_RESET',to:user.email,subject:'Reset your TCW HR Software password: '+subjectAccount,resetUrl:url.toString(),
            text:`For ${account}, create your new password within 10 minutes: ${url}. This reset link can be opened once and cannot be reused. If you did not request this, ignore this email.`,
          }}});
        });
      }
    }
    // A small floor reduces externally observable differences for ordinary requests.
    await wait(Math.max(0,350-(Date.now()-start)));
    return result;
  }
  async claimReset(body:unknown,req:Request,res:Response){
    const input=z.object({token:z.string().min(32).max(100)}).strict().parse(body);
    const now=new Date();
    const row=await this.db.passwordReset.findUnique({where:{tokenHash:digest(input.token)}});
    if(row&&!row.usedAt&&row.expiresAt>now){
      const claimToken=token();
      const claimed=await this.db.passwordReset.updateMany({where:{id:row.id,usedAt:null,expiresAt:{gt:now}},data:{tokenHash:digest(claimToken),usedAt:now}});
      if(claimed.count===1){
        res.cookie('tcw_reset_claim',claimToken,{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',path:'/',maxAge:10*60*1000});
        return {ok:true,expiresInMinutes:10};
      }
    }
    // The email URL is single-open. A refresh in the same browser remains usable
    // through the short-lived HttpOnly claim cookie, without making the URL reusable.
    const existing=String(req.cookies?.tcw_reset_claim??'');
    if(existing){
      const claimedRow=await this.db.passwordReset.findUnique({where:{tokenHash:digest(existing)}});
      if(claimedRow?.usedAt&&claimedRow.expiresAt>now)return {ok:true,expiresInMinutes:Math.max(1,Math.ceil((claimedRow.expiresAt.getTime()-now.getTime())/60000))};
    }
    throw new BadRequestException('This reset link is invalid, expired, or has already been opened.');
  }
  async reset(body:unknown,req:Request,res:Response){
    const input=z.object({password}).strict().parse(body);
    const claimToken=String(req.cookies?.tcw_reset_claim??'');
    if(!claimToken)throw new BadRequestException('This reset link is invalid, expired, or has already been used.');
    const now=new Date(),row=await this.db.passwordReset.findUnique({where:{tokenHash:digest(claimToken)}});
    if(!row||!row.usedAt||row.expiresAt<=now)throw new BadRequestException('This reset link is invalid, expired, or has already been used.');
    const passwordHash=await hashPassword(input.password);
    await this.db.$transaction(async tx=>{
      const consumed=await tx.passwordReset.deleteMany({where:{id:row.id,tokenHash:digest(claimToken),usedAt:{not:null},expiresAt:{gt:now}}});
      if(consumed.count!==1)throw new BadRequestException('This reset link is invalid, expired, or has already been used.');
      await tx.user.update({where:{id:row.userId},data:{passwordHash,mustChangePassword:false}});
      await tx.session.deleteMany({where:{userId:row.userId}});
      await tx.auditLog.create({data:{tenantId:row.tenantId,actorId:row.userId,action:'PASSWORD_RESET',entity:'auth'}});
    });
    res.clearCookie('tcw_reset_claim',{path:'/'});
    return {message:'Password created. Sign in with your new password.'};
  }
  async change(ctx:Context,body:unknown,res:Response){
    const input=z.object({currentPassword:z.string().max(128),password}).strict().parse(body);
    if(!await verifyPassword(input.currentPassword,ctx.user.passwordHash))throw new BadRequestException('Current password is incorrect.');
    const onboarding=roleOnboardingStage(ctx.user);
    if(onboarding==='contacts')throw new ForbiddenException('Verify your email and WhatsApp number first.');
    if(onboarding&&input.currentPassword===input.password)throw new BadRequestException('Choose a new password different from the current password.');
    const passwordHash=await hashPassword(input.password);
    if(onboarding){
      await this.db.$transaction(async tx=>{
        const updated=await tx.user.updateMany({
          where:{id:ctx.user.id,passwordHash:ctx.user.passwordHash,onboardingMobile:ctx.user.onboardingMobile,registeredMobile:ctx.user.onboardingMobile,verifiedEmail:ctx.user.email},
          data:{passwordHash,onboardingMobile:null,mustChangePassword:false},
        });
        if(updated.count!==1)throw new ConflictException('Account details changed. Sign in again.');
        await tx.session.deleteMany({where:{userId:ctx.user.id}});
        await tx.auditLog.create({data:{tenantId:ctx.tenantId,actorId:ctx.user.id,action:'FIRST_PASSWORD_SET',entity:'auth',entityId:ctx.user.id}});
      });
      return this.clearPasswordChangeSession(ctx,res);
    }
    if(ctx.user.role.code==='EMPLOYEE'){
      const updated=await this.db.$transaction(async tx=>{
        const user=await tx.user.update({where:{id:ctx.user.id},data:{passwordHash,mustChangePassword:false},include:{role:true}});
        await tx.session.deleteMany({where:{userId:ctx.user.id,id:{not:ctx.session.id}}});
        await tx.auditLog.create({data:{tenantId:ctx.user.tenantId,actorId:ctx.user.id,action:'FIRST_PASSWORD_SET',entity:'auth',entityId:ctx.user.id}});
        return user;
      });
      return {message:'Password changed. Continue to your workspace.',user:this.publicUser(updated)};
    }
    await this.db.$transaction([this.db.user.update({where:{id:ctx.user.id},data:{passwordHash,mustChangePassword:false}}),this.db.session.deleteMany({where:{userId:ctx.user.id}})]);
    return this.clearPasswordChangeSession(ctx,res);
  }

  private clearPasswordChangeSession(ctx:Context,res:Response){
    const names=ctx.user.role.scope==='PLATFORM'?[sessionCookieName('PLATFORM'),'tcw_admin_session','peopleos_session']:[sessionCookieName('TENANT'),'tcw_hr_session','peopleos_session'];
    for(const name of names)res.clearCookie(name,{path:'/'});
    return {message:'Password changed. Please sign in again.'};
  }
}
