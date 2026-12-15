import {isTwoDecimalCurrency} from '../../../packages/market-country';
import {employeeFormOptions,verifyEmployeeMasterNames} from './employee-form-options';
import {FieldValidationError} from '../../../packages/validation/field-errors';
import {GstVerification,gstinToVerify} from './gst-verification';
import {accountEmailAvailable,accountMobileAvailable,assertAccountEmailAvailable,assertSignupContactAvailability} from './contact-availability';
import {signupPhone} from './signup-verification';
import {confirmUserCreator} from './role-onboarding';
import {deleteCompanyUser,findCompanyFounder} from './delete-company-user';
import {DEFAULT_PRODUCT_LOGO,readPlatformLogo} from '../../../packages/branding';
import {isPlanDowngrade} from '../../../packages/subscription-policy';
import {recordSubscriptionInvoice} from './subscription-invoices';
import {activeSalesCompany,salesCompany} from './sales-pipeline';
import {faceEnrollmentSummary} from './face-profile';
import {closeFieldSessions} from './field-work';
import {localDate} from '../../../packages/attendance-engine';
import {recordProfileSalaryChange} from './salary-operations';
import {approvalRows,createApproval} from './approvals';
import {recordAssetEvent} from './people-operations';
import {lockSalaryInputs} from './payroll-lock';
import {BadRequestException,ForbiddenException,NotFoundException,ConflictException} from '@nestjs/common';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import type { Database } from '../../../packages/database';
import {hashPassword} from '../../../packages/auth';
import {randomBytes,createHash} from 'node:crypto';
import {allocateShortLoginId,temporaryPassword8} from './identifiers';
import {configs,employeeSchema,id,tenantSchema,leadSchema,planSchema,date,password} from '../../../packages/validation';
import {hasPermission,restrictedRoles} from '../../../packages/permissions';
import {audit,assertEmployee,employeeScope,platform,requirePermission,tenant,Context} from './context';
import {syncCompanyAccess} from './billing';
import {sendPush} from './push';
import {validateCompanyProfile} from '../../../packages/validation/company-profile';
export class DataService {
  constructor(public db:Database,public gst=new GstVerification()){}
  private object(value:any):Record<string,any>{return value&&typeof value==='object'&&!Array.isArray(value)?{...value}:{};}
  private async trialRows(){
    await syncCompanyAccess(this.db);
    const companies=await this.db.tenant.findMany({orderBy:{createdAt:'desc'},take:1000});
    const trialCompanies=companies.filter(company=>{const profile=this.object(company.profile);return company.status==='TRIAL'||!!profile.trialDays||['SELF_SERVICE','ADMIN_CREATED'].includes(String(profile.signupSource??''));});
    const tenantIds=trialCompanies.map(c=>c.id);
    if(!tenantIds.length)return {items:[],summary:{total:0,active:0,expiringSoon:0,callDue:0,contacted:0,converted:0}};
    const [users,employees,logins,leads]=await Promise.all([
      this.db.user.findMany({where:{tenantId:{in:tenantIds}},select:{tenantId:true,name:true,email:true,loginId:true,active:true,role:{select:{code:true}}}}),
      this.db.employee.findMany({where:{tenantId:{in:tenantIds},deletedAt:null},select:{tenantId:true}}),
      this.db.auditLog.findMany({where:{tenantId:{in:tenantIds},action:'LOGIN_SUCCEEDED'},orderBy:{createdAt:'desc'},take:5000,select:{tenantId:true,createdAt:true}}),
      this.db.lead.findMany({orderBy:{createdAt:'desc'},take:2000})
    ]);
    const counts=new Map<string,number>();for(const employee of employees)counts.set(employee.tenantId,(counts.get(employee.tenantId)??0)+1);
    const lastLogin=new Map<string,Date>();for(const row of logins)if(row.tenantId&&!lastLogin.has(row.tenantId))lastLogin.set(row.tenantId,row.createdAt);
    const now=Date.now(),day=86400000;
    const items=trialCompanies.map(company=>{
      const profile=this.object(company.profile),owner=users.find(u=>u.tenantId===company.id&&u.role.code==='COMPANY_OWNER')??users.find(u=>u.tenantId===company.id);
      const lead=leads.find(l=>l.notes?.includes(company.code))??leads.find(l=>l.company===company.name&&(!owner?.email||l.email===owner.email));
      const trialEndRaw=profile.trialOriginalEndsAt??company.expiresAt,trialEndAt=trialEndRaw?new Date(trialEndRaw):null,trialEndMs=trialEndAt?.getTime()??0;
      const nextFollowupRaw=Object.prototype.hasOwnProperty.call(profile,'trialNextFollowupAt')?profile.trialNextFollowupAt:(lead?.nextFollowup??trialEndAt),nextFollowupAt=nextFollowupRaw?new Date(nextFollowupRaw):null;
      const converted=company.status==='ACTIVE'&&trialEndMs>0&&trialEndMs<=now;
      let followupStatus=String(profile.trialFollowupStatus??(company.status==='TRIAL'?'PENDING':company.status==='ACTIVE'?'CONVERTED':'CALL_DUE'));
      if(company.status==='ACTIVE')followupStatus='CONVERTED';else if(trialEndMs&&trialEndMs<=now&&['PENDING',''].includes(followupStatus))followupStatus='CALL_DUE';
      const unresolved=['PENDING','CALL_DUE','NO_ANSWER','FOLLOW_UP'].includes(followupStatus),scheduled=['CONTACTED','INTERESTED'].includes(followupStatus)&&!!nextFollowupAt;const needsCall=company.status!=='ACTIVE'&&!!trialEndMs&&trialEndMs<=now&&followupStatus!=='NOT_INTERESTED'&&(unresolved?(!nextFollowupAt||nextFollowupAt.getTime()<=now):scheduled?nextFollowupAt!.getTime()<=now:false);
      const daysRemaining=trialEndMs?Math.ceil((trialEndMs-now)/day):null,daysSinceExpired=trialEndMs&&trialEndMs<now?Math.floor((now-trialEndMs)/day):0;
      return {id:company.id,companyId:company.id,company:company.name,companyCode:company.code,tenantStatus:company.status,plan:company.plan,employeeLimit:company.employeeLimit,employeesUsed:counts.get(company.id)??0,createdAt:company.createdAt,trialStartedAt:profile.trialStartedAt??company.createdAt,trialEndsAt:trialEndAt,daysRemaining,daysSinceExpired,source:profile.signupSource??'LEGACY',contactName:owner?.name??lead?.contactName??'',email:owner?.email??lead?.email??'',loginId:owner?.loginId??'',phone:profile.ownerPhone??lead?.phone??'',contactConsent:!!profile.contactConsentAt,contactConsentAt:profile.contactConsentAt??null,lastLoginAt:lastLogin.get(company.id)??null,leadId:lead?.id??null,leadStage:lead?.stage??null,leadValue:lead?.value??0,followupStatus,nextFollowupAt,followupNotes:profile.trialFollowupNotes??'',lastContactedAt:profile.trialLastContactedAt??null,needsCall,converted};
    });
    return {items,summary:{total:items.length,active:items.filter(r=>r.tenantStatus==='TRIAL').length,expiringSoon:items.filter(r=>r.tenantStatus==='TRIAL'&&r.daysRemaining!==null&&r.daysRemaining>=0&&r.daysRemaining<=2).length,callDue:items.filter(r=>r.needsCall).length,contacted:items.filter(r=>['CONTACTED','INTERESTED'].includes(r.followupStatus)).length,converted:items.filter(r=>r.followupStatus==='CONVERTED').length}};
  }
  async dashboard(ctx:Context){
    requirePermission(ctx,'dashboard','VIEW');
    if(ctx.user.role.scope==='PLATFORM'){
      const [companies,leads,invoices,activity,support,employees]=await Promise.all([
        hasPermission(ctx.user.role.permissions,'tenants','VIEW')?this.db.tenant.findMany({orderBy:{createdAt:'desc'}}):[],
        hasPermission(ctx.user.role.permissions,'sales','VIEW')?this.db.lead.findMany():[],
        hasPermission(ctx.user.role.permissions,'billing','VIEW')?this.db.invoice.findMany():[],
        hasPermission(ctx.user.role.permissions,'audit','VIEW')?this.db.auditLog.findMany({where:{tenantId:null},orderBy:{createdAt:'desc'},take:8}):[],
        hasPermission(ctx.user.role.permissions,'support','VIEW')?this.db.supportTicket.findMany({orderBy:{updatedAt:'desc'},take:20}):[],
        hasPermission(ctx.user.role.permissions,'tenants','VIEW')?this.db.employee.count({where:{deletedAt:null}}):0]);
      const trials=hasPermission(ctx.user.role.permissions,'tenants','VIEW')?await this.trialRows():{items:[],summary:{total:0,active:0,expiringSoon:0,callDue:0,contacted:0,converted:0}};
      return {companies,leads,invoices,activity,support,employeeCount:employees,trials:trials.items.slice(0,8),trialSummary:trials.summary};
    }
    const tid=tenant(ctx),scope=await employeeScope(this.db,ctx),employeeSelf=ctx.user.role.code==='EMPLOYEE';
    const employeeWhere={tenantId:tid,deletedAt:null,...(scope?{id:{in:scope}}:{})};
    const owned={tenantId:tid,...(scope?{employeeId:{in:scope}}:{})};
    const [company,employees,attendance,leave,jobs,departments,events,activity,payroll,devices,support,unreadNotifications,latestPunchRows]=await Promise.all([
      this.db.tenant.findUnique({where:{id:tid}}),
      this.db.employee.findMany({where:employeeWhere,select:{id:true,firstName:true,lastName:true,photo:true,departmentId:true,designation:true,status:true,joiningDate:true,monthlySalary:hasPermission(ctx.user.role.permissions,'payroll','VIEW')}}),
      hasPermission(ctx.user.role.permissions,'attendance','VIEW')?this.db.attendanceDaily.findMany({where:{...owned,date:{gte:new Date(Date.now()-7*86400000)}},orderBy:{date:'asc'}}):[],
      hasPermission(ctx.user.role.permissions,'leave','VIEW')?this.db.leaveRequest.findMany({where:owned,orderBy:{createdAt:'desc'},take:200}):[],
      hasPermission(ctx.user.role.permissions,'recruitment','VIEW')?this.db.job.count({where:{tenantId:tid,status:'OPEN'}}):0,
      this.db.department.findMany({where:{tenantId:tid}}),
      this.db.calendarEvent.findMany({where:{tenantId:tid,OR:[{date:{gte:new Date(new Date().toISOString().slice(0,10))}},{endDate:{gte:new Date(new Date().toISOString().slice(0,10))}}]},orderBy:{date:'asc'},take:5}),
      hasPermission(ctx.user.role.permissions,'audit','VIEW')?this.db.auditLog.findMany({where:{tenantId:tid},orderBy:{createdAt:'desc'},take:6}):[],
      hasPermission(ctx.user.role.permissions,'payroll','VIEW')?(employeeSelf&&ctx.user.employeeId?this.db.payrollItem.findFirst({where:{tenantId:tid,employeeId:ctx.user.employeeId,run:{status:'LOCKED'}},include:{run:{select:{month:true,status:true}}},orderBy:{createdAt:'desc'}}):this.db.payrollRun.findFirst({where:{tenantId:tid},orderBy:{month:'desc'}})):null,
      hasPermission(ctx.user.role.permissions,'devices','VIEW')?this.db.attendanceDevice.findMany({where:{tenantId:tid},select:{id:true,name:true,status:true,lastSeenAt:true}}):[],
      !employeeSelf&&hasPermission(ctx.user.role.permissions,'support','VIEW')?this.db.supportTicket.findMany({where:{tenantId:tid,status:{not:'RESOLVED'}},orderBy:{updatedAt:'desc'},take:8}):[],
      this.db.notification.count({where:{tenantId:tid,userId:ctx.user.id,readAt:null}}),
      employeeSelf&&ctx.user.employeeId&&hasPermission(ctx.user.role.permissions,'attendance','VIEW')?this.db.attendancePunch.findMany({where:{tenantId:tid,employeeId:ctx.user.employeeId},orderBy:{punchTime:'desc'},take:100,select:{id:true,punchType:true,punchTime:true,verificationType:true,rawPayload:true}}):[]]);
    const validPunchRows=(latestPunchRows as any[]).filter(p=>p.verificationType!=='FACE_SCAN'||['IN','OUT'].includes(String(p.rawPayload?.intent??''))),latestRaw=validPunchRows[0]??(latestPunchRows as any[])[0]??null,latestPunch=latestRaw?{id:latestRaw.id,punchType:latestRaw.punchType,punchTime:latestRaw.punchTime,verificationType:latestRaw.verificationType}:null;
    return {company,employees,attendance,leave,jobs,departments,events,activity,payroll,devices,support,unreadNotifications,latestPunch};
  }
  async company(ctx:Context,body?:unknown){
    const tid=tenant(ctx);requirePermission(ctx,'company',body?'EDIT':'VIEW');
    if(!body){const [company,branding]=await Promise.all([this.db.tenant.findUnique({where:{id:tid}}),this.db.platformSetting.findUnique({where:{key:'branding'}})]);return company?{...company,defaultLogo:readPlatformLogo(branding?.value)??DEFAULT_PRODUCT_LOGO}:null;}
    const schema=z.object({name:z.string().trim().min(1).max(200),currency:z.string().regex(/^[A-Z]{3}$/),timezone:z.string().refine(v=>{try{new Intl.DateTimeFormat('en',{timeZone:v});return true}catch{return false}}),profile:z.object({legalName:z.string().max(200).optional(),industry:z.string().max(100).optional(),companyType:z.string().max(100).optional(),registrationNumber:z.string().max(80).optional(),foundedYear:z.string().max(4).optional(),contactPerson:z.string().max(120).optional(),contactDesignation:z.string().max(120).optional(),billingEmail:z.string().max(200).optional(),website:z.string().max(200).optional(),email:z.string().max(200).optional(),phone:z.string().max(40).optional(),address:z.string().max(1000).optional(),city:z.string().max(100).optional(),state:z.string().max(100).optional(),country:z.string().max(100).optional(),postalCode:z.string().max(20).optional(),taxId:z.string().max(50).optional(),pan:z.string().max(20).optional(),dateFormat:z.string().max(40).optional(),financialYear:z.string().max(40).optional(),supportEmail:z.string().max(200).optional(),footer:z.string().max(200).optional(),primaryColor:z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),salaryDay:z.number().int().min(1).max(31).optional(),autoPayroll:z.boolean().optional(),payoutProvider:z.enum(['NONE','MANUAL','BANK_FILE','BANK_API','RAZORPAYX','CASHFREE','CUSTOM']).optional(),payoutMode:z.enum(['IMPS','NEFT','RTGS']).optional(),payoutAccountLabel:z.string().max(120).optional()}).strict(),logo:z.string().max(8_000_000).nullable().optional()}).strict();
    const input=schema.parse(body);
    if(input.logo){
      if(!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(input.logo))throw new BadRequestException('Use a PNG or JPEG logo up to 5 MB.');
      const raw=Buffer.from(input.logo.split(',')[1],'base64');
      const png=raw.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
      const jpg=raw[0]===255&&raw[1]===216&&raw[2]===255;
      if(raw.length>5*1024*1024||(!png&&!jpg))throw new BadRequestException('Use a valid PNG or JPEG logo up to 5 MB.');
    }
    const observed=await this.db.tenant.findUniqueOrThrow({where:{id:tid},select:{profile:true,currency:true}});
    const saved=this.object(observed.profile);
    const checkedGstin=gstinToVerify(validateCompanyProfile(input.profile,saved),saved);
    await this.gst.verify(checkedGstin);
    return this.db.$transaction(async tx=>{
      // Payroll preparation takes this lock before reading the company's currency.
      if(input.currency!==observed.currency)await lockSalaryInputs(tx,tid);
      await tx.$queryRaw`SELECT id FROM tenants WHERE id=${tid}::uuid FOR UPDATE`;
      const before=await tx.tenant.findUniqueOrThrow({where:{id:tid}});
      if(input.currency!==before.currency){
        if(before.currency!==observed.currency)throw new FieldValidationError({currency:'Currency changed. Refresh Company Settings and try again.'},409);
        if(!isTwoDecimalCurrency(input.currency))throw new FieldValidationError({currency:'Choose a supported currency with two decimal places, such as INR, USD, EUR, GBP or AED.'});
        // Legacy amounts do not carry a currency of their own. Never relabel existing records.
        const [payroll,employees,salaries,contracts,adjustments,payItems,loans,invoices,checkouts]=await Promise.all([
          tx.payrollRun.count({where:{tenantId:tid}}),tx.employee.count({where:{tenantId:tid,monthlySalary:{gt:0}}}),
          tx.salaryVersion.count({where:{tenantId:tid}}),tx.salaryContract.count({where:{tenantId:tid}}),
          tx.payrollAdjustment.count({where:{tenantId:tid}}),tx.payrollPayItem.count({where:{tenantId:tid}}),
          tx.payrollLoan.count({where:{tenantId:tid}}),tx.invoice.count({where:{tenantId:tid}}),
          tx.billingCheckout.count({where:{tenantId:tid,state:{notIn:['QUOTED','ABANDONED','FAILED']}}})
        ]);
        if(payroll||employees||salaries||contracts||adjustments||payItems||loans||invoices||checkouts)throw new FieldValidationError({currency:'Existing payroll or billing records use the saved currency. Changing it here would relabel those amounts.'},409);
      }
      const previous=this.object(before.profile);
      const profile={...previous,...validateCompanyProfile(input.profile,previous)};
      const requiredGstin=gstinToVerify(profile,previous);
      if(requiredGstin&&requiredGstin!==checkedGstin)throw new FieldValidationError({taxId:'Company details changed. Save again to verify the GSTIN.'},409);
      const after=await tx.tenant.update({where:{id:tid},data:{...input,profile}});
      await audit(tx,ctx,'COMPANY_UPDATED','company',tid,before,after);
      return after;
    });
  }
  private async references(tx:any,ctx:Context,values:any,refs:Record<string,string>){
    for(const [field,model] of Object.entries(refs))if(values[field]){
      if(model==='employee'){await assertEmployee(tx,ctx,values[field]);continue;}
      if(!await tx[model].findFirst({where:{tenantId:tenant(ctx),id:values[field]}}))throw new BadRequestException(`Invalid ${field}.`);
    }
  }
  async organizationChart(ctx:Context){
    const tid=tenant(ctx);requirePermission(ctx,'organization','VIEW');requirePermission(ctx,'employees','VIEW');
    const scope=await employeeScope(this.db,ctx);
    const [items,departments]=await Promise.all([
      this.db.employee.findMany({where:{tenantId:tid,deletedAt:null,...(scope?{id:{in:scope}}:{})},select:{id:true,employeeCode:true,firstName:true,lastName:true,designation:true,status:true,managerId:true,departmentId:true},orderBy:[{firstName:'asc'},{id:'asc'}]}),
      this.db.department.findMany({where:{tenantId:tid},select:{id:true,name:true}})
    ]);
    const names=new Map(departments.map(d=>[d.id,d.name]));
    return {items:items.map(p=>({...p,departmentName:p.departmentId?names.get(p.departmentId)??'':''}))};
  }
  async employees(ctx:Context,method:string,recordId?:string,body?:unknown,query:any={}){
    if(method==='GET'&&recordId==='form-options')return employeeFormOptions(this.db,ctx);
    const tid=tenant(ctx), action=method==='GET'?'VIEW':method==='POST'?'CREATE':method==='DELETE'?'DELETE':'EDIT';requirePermission(ctx,'employees',action);
    const scope=await employeeScope(this.db,ctx);
    const where:any={tenantId:tid,deletedAt:null,...(scope?{id:{in:scope}}:{})};
    const canSalary=hasPermission(ctx.user.role.permissions,'payroll','VIEW');
    const clean=(row:any)=>{if(canSalary)return row;const{monthlySalary,...rest}=row;const personal=this.object(rest.personal);for(const key of ['bankName','accountHolder','accountNumber','ifsc','bankBranch'])delete personal[key];return {...rest,personal};};
    if(method==='GET'){
      if(recordId){const row=await this.db.employee.findFirst({where:{...where,id:id.parse(recordId),...(scope?{AND:{id:{in:scope}}}:{})}});if(!row)throw new NotFoundException();let designation=row.designation;if(/^[0-9a-f-]{36}$/i.test(designation)){const master=await this.db.designation.findFirst({where:{id:designation,tenantId:tid},select:{name:true}});if(master)designation=master.name;}const [department,branch,shift,manager,team]=await Promise.all([
        row.departmentId?this.db.department.findFirst({where:{tenantId:tid,id:row.departmentId},select:{name:true}}):null,
        row.branchId?this.db.branch.findFirst({where:{tenantId:tid,id:row.branchId},select:{name:true}}):null,
        row.shiftId?this.db.shift.findFirst({where:{tenantId:tid,id:row.shiftId},select:{name:true}}):null,
        row.managerId?this.db.employee.findFirst({where:{tenantId:tid,id:row.managerId,deletedAt:null},select:{firstName:true,lastName:true}}):null,
        row.teamId?this.db.team.findFirst({where:{tenantId:tid,id:row.teamId},select:{name:true}}):null
      ]);return clean({...row,designation,teamName:team?.name??null,departmentName:department?.name??null,branchName:branch?.name??null,shiftName:shift?.name??null,managerName:manager?`${manager.firstName} ${manager.lastName}`:null});}
      const scopeWhere={...where};
      if(query.q){const q=String(query.q).trim().slice(0,100),parts=q.split(/\s+/).filter(Boolean);where.OR=[{firstName:{contains:q,mode:'insensitive'}},{lastName:{contains:q,mode:'insensitive'}},{email:{contains:q,mode:'insensitive'}},{employeeCode:{contains:q,mode:'insensitive'}},...(parts.length>1?[{AND:[{firstName:{contains:parts[0],mode:'insensitive'}},{lastName:{contains:parts.slice(1).join(' '),mode:'insensitive'}}]}]:[])];}
      if(query.status)where.status=String(query.status);
      if(query.departmentId)where.departmentId=id.parse(query.departmentId);
      if(query.branchId)where.branchId=id.parse(query.branchId);
      if(query.teamId)where.teamId=id.parse(query.teamId);
      const take=Math.min(500,Math.max(1,Number(query.pageSize)||25)),page=Math.max(1,Number(query.page)||1);
      if(query.shiftId)where.shiftId=id.parse(query.shiftId);
      const sort=String(query.sort??'recent');
      const orderBy:any=sort==='name'?[{firstName:'asc'},{lastName:'asc'},{id:'asc'}]:sort==='joined'?[{joiningDate:'desc'},{id:'desc'}]:[{createdAt:'desc'},{id:'desc'}];
      const summaryPromise=query.includeSummary==='true'?(async()=>{
        const company=await this.db.tenant.findUniqueOrThrow({where:{id:tid},select:{timezone:true}});
        const parts=new Intl.DateTimeFormat('en-CA',{timeZone:company.timezone,year:'numeric',month:'2-digit'}).formatToParts(new Date());
        const year=Number(parts.find(p=>p.type==='year')!.value),monthNumber=Number(parts.find(p=>p.type==='month')!.value);
        const [statuses,departmentGroups,branchGroups,shiftGroups,joining]=await Promise.all([
          this.db.employee.groupBy({by:['status'],where:scopeWhere,_count:{_all:true}}),
          this.db.employee.groupBy({by:['departmentId'],where:scopeWhere,_count:{_all:true}}),
          this.db.employee.groupBy({by:['branchId'],where:scopeWhere,_count:{_all:true}}),
          this.db.employee.groupBy({by:['shiftId'],where:scopeWhere,_count:{_all:true}}),
          this.db.employee.count({where:{...scopeWhere,joiningDate:{gte:new Date(Date.UTC(year,monthNumber-1,1)),lt:new Date(Date.UTC(year,monthNumber,1))}}})
        ]);
        return {total:statuses.reduce((n,r)=>n+r._count._all,0),active:statuses.find(r=>r.status==='ACTIVE')?._count._all??0,probation:statuses.find(r=>r.status==='PROBATION')?._count._all??0,notice:statuses.find(r=>r.status==='NOTICE')?._count._all??0,inactive:statuses.find(r=>r.status==='INACTIVE')?._count._all??0,joining,departments:departmentGroups.filter(r=>r.departmentId).length,departmentIds:departmentGroups.map(r=>r.departmentId),branchIds:branchGroups.map(r=>r.branchId),shiftIds:shiftGroups.map(r=>r.shiftId)};
      })():Promise.resolve(null);
      const [items,total,departments,branches,designations,shifts,summary]=await Promise.all([this.db.employee.findMany({where,orderBy,take,skip:(page-1)*take}),this.db.employee.count({where}),this.db.department.findMany({where:{tenantId:tid},select:{id:true,name:true}}),this.db.branch.findMany({where:{tenantId:tid},select:{id:true,name:true}}),this.db.designation.findMany({where:{tenantId:tid},select:{id:true,name:true}}),this.db.shift.findMany({where:{tenantId:tid},select:{id:true,name:true}}),summaryPromise]);
      const departmentNames=new Map(departments.map(r=>[r.id,r.name])),branchNames=new Map(branches.map(r=>[r.id,r.name])),designationNames=new Map(designations.map(r=>[r.id,r.name])),shiftNames=new Map(shifts.map(r=>[r.id,r.name]));
      return {items:items.map(row=>clean({...row,departmentName:row.departmentId?departmentNames.get(row.departmentId)??'':null,branchName:row.branchId?branchNames.get(row.branchId)??'':null,shiftName:row.shiftId?shiftNames.get(row.shiftId)??'':null,designation:designationNames.get(row.designation)??row.designation})),total,page,pageSize:take,...(summary?{summary:{total:summary.total,active:summary.active,probation:summary.probation,notice:summary.notice,inactive:summary.inactive,joining:summary.joining,departments:summary.departments},filters:{departments:departments.filter(r=>summary.departmentIds.includes(r.id)),branches:branches.filter(r=>summary.branchIds.includes(r.id)),shifts:shifts.filter(r=>summary.shiftIds.includes(r.id))}}:{})};
    }
    if(restrictedRoles.has(ctx.user.role.code))throw new ForbiddenException('Employee records are managed by HR.');
    return this.db.$transaction(async tx=>{
      await lockSalaryInputs(tx,tid);
      const before=recordId?await tx.employee.findFirst({where:{...where,id:id.parse(recordId)}}):null;
      if(recordId&&!before)throw new NotFoundException('Employee not found.');
      if(method==='DELETE'){
        const employeeId=before!.id;
        const rawPunchesRetained=await tx.attendancePunch.count({where:{tenantId:tid,employeeId}});
        const linkedUsers=await tx.user.findMany({where:{tenantId:tid,employeeId},select:{id:true}});
        const userIds=linkedUsers.map(u=>u.id);
        await tx.employeeBiometricDevice.updateMany({where:{tenantId:tid,employeeId},data:{status:'REVOKED'}});
        await tx.employeeFaceProfile.deleteMany({where:{tenantId:tid,employeeId}});
        await tx.deviceEmployeeMap.deleteMany({where:{tenantId:tid,employeeId}});
        await tx.attendanceDaily.deleteMany({where:{tenantId:tid,employeeId}});
        await tx.leaveRequest.deleteMany({where:{tenantId:tid,employeeId}});
        await tx.goal.deleteMany({where:{tenantId:tid,employeeId}});
        await tx.expenseClaim.deleteMany({where:{tenantId:tid,employeeId}});
        await tx.travelRequest.deleteMany({where:{tenantId:tid,employeeId}});
        await tx.employeeExit.deleteMany({where:{tenantId:tid,employeeId}});
        await tx.document.deleteMany({where:{tenantId:tid,employeeId}});
        await tx.activityEvent.deleteMany({where:{tenantId:tid,employeeId}});
        const assignedAssets=await tx.asset.findMany({where:{tenantId:tid,employeeId}});for(const asset of assignedAssets){await recordAssetEvent(tx,ctx,asset,{...asset,employeeId:null,status:'AVAILABLE'});}
        await tx.asset.updateMany({where:{tenantId:tid,employeeId},data:{employeeId:null,status:'AVAILABLE'}});
        await tx.employeeTask.deleteMany({where:{tenantId:tid,employeeId}});
        await tx.employee.updateMany({where:{tenantId:tid,managerId:employeeId},data:{managerId:null}});

        if(userIds.length){
          await tx.pushSubscription.deleteMany({where:{userId:{in:userIds}}});
          await tx.passwordReset.deleteMany({where:{userId:{in:userIds}}});
          await tx.notification.deleteMany({where:{tenantId:tid,userId:{in:userIds}}});
          await tx.meghnaConversation.deleteMany({where:{tenantId:tid,userId:{in:userIds}}});
          await tx.session.deleteMany({where:{userId:{in:userIds}}});
          await tx.userSecurity.deleteMany({where:{userId:{in:userIds}}});
          await tx.user.deleteMany({where:{id:{in:userIds},tenantId:tid}});
        }

        await tx.employee.update({where:{id:employeeId},data:{deletedAt:new Date(),status:'INACTIVE',managerId:null,teamId:null}});

        await audit(tx,ctx,'EMPLOYEE_DELETED','employees',employeeId,before,{operationalDataCleared:true,rawPunchesRetained,historicalPayrollRetained:true,linkedUsers:userIds.length});
        return {ok:true,deleted:true,rawPunchesRetained};
      }
      const {expectedUpdatedAt,...employeeBody}=z.object({expectedUpdatedAt:z.iso.datetime().optional()}).passthrough().parse(body);
      if(before&&expectedUpdatedAt&&before.updatedAt.toISOString()!==expectedUpdatedAt)throw new ConflictException('Employee profile changed. Close and reopen the profile before saving.');
      const input=employeeSchema.parse(employeeBody);
      if(input.photo){
        if(!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(input.photo))throw new BadRequestException('Use a PNG or JPEG employee photo up to 5 MB.');
        const raw=Buffer.from(input.photo.split(',')[1],'base64');
        const png=raw.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
        const jpg=raw[0]===255&&raw[1]===216&&raw[2]===255;
        if(raw.length>5*1024*1024||(!png&&!jpg))throw new BadRequestException('Use a valid PNG or JPEG employee photo up to 5 MB.');
      }
      if(before && !Object.prototype.hasOwnProperty.call(body??{},'teamId'))input.teamId=before.teamId;
      if(before && !(body as any)?.personal)input.personal=before.personal as any;
      if(before && !canSalary && !Object.prototype.hasOwnProperty.call(body??{},"monthlySalary"))input.monthlySalary=before.monthlySalary;
      if(!canSalary&&((before&&input.monthlySalary!==before.monthlySalary)||(!before&&input.monthlySalary>0)))throw new ForbiddenException('Payroll permission is required to set salary.');
      if(!canSalary){const submitted=this.object((body as any)?.personal);if(['bankName','accountHolder','accountNumber','ifsc','bankBranch'].some(k=>Object.prototype.hasOwnProperty.call(submitted,k)))throw new ForbiddenException('Payroll permission is required to edit employee bank details.');}
      // HR forms omit fields their role cannot see. Preserve those bank fields
      // when replacing the personal JSON with the submitted profile details.
      if(before&&!canSalary){
        const previous=this.object(before.personal);
        for(const key of ['bankName','accountHolder','accountNumber','ifsc','bankBranch'] as const){
          if(Object.prototype.hasOwnProperty.call(previous,key))input.personal[key]=previous[key];
        }
      }
      await this.references(tx,ctx,input,{departmentId:'department',branchId:'branch',teamId:'team',shiftId:'shift',managerId:'employee'});
      await verifyEmployeeMasterNames(tx,tid,input,before?{designation:before.designation,personal:this.object(before.personal)}:undefined);
      if(input.managerId){
        let current:string|null|undefined=input.managerId;const seen=new Set<string>(recordId?[recordId]:[]);
        while(current){if(seen.has(current))throw new BadRequestException('Reporting relationships cannot form a cycle.');seen.add(current);current=(await tx.employee.findFirst({where:{id:current,tenantId:tid},select:{managerId:true}}))?.managerId;}
      }
      if(!before){
        await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${tid}::uuid FOR UPDATE`;
        const company=await tx.tenant.findUniqueOrThrow({where:{id:tid}});
        if(await tx.employee.count({where:{tenantId:tid,deletedAt:null}})>=company.employeeLimit)throw new ConflictException('Your plan employee limit has been reached.');
      }
      if(!before){
        const codeMatch=await tx.employee.findFirst({where:{tenantId:tid,employeeCode:input.employeeCode},select:{deletedAt:true}});
        if(codeMatch)throw new ConflictException(codeMatch.deletedAt?'This Employee ID is already reserved by an archived employee profile. Use another ID or restore that profile.':'This Employee ID is already used by another employee.');
        const emailMatch=await tx.employee.findFirst({where:{tenantId:tid,email:input.email.toLowerCase()},select:{deletedAt:true}});
        if(emailMatch)throw new ConflictException(emailMatch.deletedAt?'This email is already reserved by an archived employee profile. Use another email or restore that profile.':'This email is already used by another employee.');
      }
      if(before&&(input.employeeCode!==before.employeeCode||input.email!==before.email)){
        const [codeMatch,emailMatch]=await Promise.all([
          input.employeeCode!==before.employeeCode?tx.employee.findFirst({where:{tenantId:tid,id:{not:before.id},employeeCode:input.employeeCode},select:{id:true}}):null,
          input.email!==before.email?tx.employee.findFirst({where:{tenantId:tid,id:{not:before.id},email:input.email.toLowerCase()},select:{id:true}}):null,
        ]);
        const errors:Record<string,string>={};
        if(codeMatch)errors.employeeCode='This Employee ID is already used or reserved by another employee.';
        if(emailMatch)errors.email='This email is already used or reserved by another employee.';
        if(Object.keys(errors).length)throw new FieldValidationError(errors,409);
      }
      if(before&&input.monthlySalary!==before.monthlySalary&&await tx.salaryVersion.count({where:{tenantId:tid,employeeId:before.id}}))throw new ConflictException('Use Salary structure to record an effective salary revision.');
      await recordProfileSalaryChange(tx,ctx,before,input);
      const after=before?await tx.employee.update({where:{id:before.id},data:input}):await tx.employee.create({data:{tenantId:tid,...input}});
      let appAccessNote:string|undefined;
      if(!before&&String(after.email??'').trim()){
        const email=String(after.email).trim().toLowerCase();
        const available=await accountEmailAvailable(tx,email,{tenantId:tid});
        if(!available)appAccessNote='Employee profile created. App access requires a different email address.';
        else{
        const role=await tx.role.findUnique({where:{code:'EMPLOYEE'}});
        if(!role||role.scope!=='TENANT')throw new BadRequestException('Employee role is not configured.');
        const company=await tx.tenant.findUniqueOrThrow({where:{id:tid},select:{name:true,code:true}});
        const temporaryPassword=temporaryPassword8();
        const loginId=await allocateShortLoginId(tx as unknown as Database,tid);
        const user=await tx.user.create({data:{tenantId:tid,name:`${after.firstName} ${after.lastName}`.trim(),email,loginId,roleId:role.id,employeeId:after.id,active:true,passwordHash:await hashPassword(temporaryPassword),mustChangePassword:true}});
        const loginUrl=new URL('/login',process.env.EMPLOYEE_URL??'https://employee.techcyberwarrior.in').toString();
        const installUrl=new URL('/login?install=1',process.env.EMPLOYEE_URL??'https://employee.techcyberwarrior.in').toString();
        await tx.outbox.create({data:{tenantId:tid,kind:'EMAIL',payload:{type:'EMPLOYEE_LOGIN',to:email,subject:`Welcome to ${company.name} — your TCW Employee login details`,company:company.name,employeeName:`${after.firstName} ${after.lastName}`.trim(),companyCode:company.code,loginId:user.loginId,employeeCode:after.employeeCode,email,employeePhone:after.phone??'',designation:after.designation??'',joiningDate:after.joiningDate?.toISOString?.().slice(0,10)??'',tempPassword:temporaryPassword,loginUrl,installUrl,text:`Welcome to ${company.name}, ${after.firstName} ${after.lastName}. Your TCW Employee account has been created.\n\nCompany: ${company.name}\nCompany Code: ${company.code}\nEmployee: ${after.firstName} ${after.lastName}\nEmployee ID: ${after.employeeCode}\nEmail: ${email}\nMobile: ${after.phone??'Not provided'}\nDesignation: ${after.designation??'Not provided'}\nJoining date: ${after.joiningDate?.toISOString?.().slice(0,10)??'Not provided'}\nUser ID: ${user.loginId}\nTemporary password: ${temporaryPassword}\n\nSign in: ${loginUrl}\nOpen or install the employee app: ${installUrl}\n\nFor security, create a private password after your first sign-in. You can use the employee workspace to check in and out, review attendance, submit leave requests, view payslips and update your profile. On Android, open the app link and select Install app. On iPhone, open it in Safari, tap Share, then Add to Home Screen.`}}});
        }
      }
      await audit(tx,ctx,before?'EMPLOYEE_UPDATED':'EMPLOYEE_CREATED','employees',after.id,before,after);
      if(!before){const message=appAccessNote??'Employee app access was created and a welcome email with sign-in details was queued.';const notice=await tx.notification.create({data:{tenantId:tid,userId:ctx.user.id,title:'New employee added',message:`${after.firstName} ${after.lastName} (${after.employeeCode}) was added to the workforce. ${message}`}});sendPush(this.db,{tenantId:tid,userId:ctx.user.id,title:notice.title,body:notice.message,url:'/employees',tag:'tcw-'+notice.id}).catch(()=>{});}
      return {...clean(after),...(appAccessNote?{appAccessNote}:{})};
    });
  }
  private async assertMasterNotInUse(tx:any,tid:string,type:string,recordId:string,before:any){
    let count=0,label='record';
    if(type==='branches'){label='Branch';count=(await Promise.all([tx.employee.count({where:{tenantId:tid,deletedAt:null,branchId:recordId}}),tx.attendanceDevice.count({where:{tenantId:tid,branchId:recordId}})])).reduce((a,b)=>a+b,0);}
    else if(type==='departments'){label='Department';count=(await Promise.all([tx.employee.count({where:{tenantId:tid,deletedAt:null,departmentId:recordId}}),tx.job.count({where:{tenantId:tid,departmentId:recordId}})])).reduce((a,b)=>a+b,0);}
    else if(type==='teams'){label='Team';count=await tx.employee.count({where:{tenantId:tid,deletedAt:null,teamId:recordId}});}
    else if(type==='locations'){label='Work location';count=await tx.employee.count({where:{tenantId:tid,deletedAt:null,personal:{path:['workLocation'],equals:String(before?.name??'')}}});}
    else if(type==='designations'){label='Designation';count=await tx.employee.count({where:{tenantId:tid,deletedAt:null,designation:{in:[recordId,String(before?.name??'')]}}});}
    else if(type==='shifts'){label='Shift';count=(await Promise.all([tx.employee.count({where:{tenantId:tid,deletedAt:null,shiftId:recordId}}),tx.attendanceDaily.count({where:{tenantId:tid,shiftId:recordId}})])).reduce((a,b)=>a+b,0);}
    else if(type==='leave-types'){label='Leave type';count=await tx.leaveRequest.count({where:{tenantId:tid,leaveTypeId:recordId}});}
    if(count>0)throw new ConflictException(`${label} is already in use and cannot be deleted. Remove or change its assignments first.`);
  }
  async resource(ctx:Context,type:string,method:string,recordId?:string,body?:unknown,query:any={}){
    const cfg=configs[type];if(!cfg)throw new NotFoundException();const tid=tenant(ctx);
    requirePermission(ctx,cfg.resource,method==='GET'?'VIEW':method==='POST'?'CREATE':method==='DELETE'?'DELETE':'EDIT');
    if(['DELETE','PATCH'].includes(method)&&['expenses','travel','exit'].includes(type))throw new BadRequestException('Use the review workflow for submitted requests.');
    if(restrictedRoles.has(ctx.user.role.code)&&method!=='GET'&&!['expenses','travel'].includes(type))throw new ForbiddenException('This action requires an administrator.');
    const scope=cfg.employeeScoped?await employeeScope(this.db,ctx):null;
    const where:any={tenantId:tid,...(scope?{employeeId:{in:scope}}:{})};
    if(query.q){const q=String(query.q).trim().slice(0,100);if(q){const searchable=['name','title','code','location','email','subject','company','description','serialNumber','model'];const schemaShape=(cfg.schema as any).shape??{};const fields=searchable.filter(field=>field in schemaShape);if(fields.length)where.OR=fields.map(field=>({[field]:{contains:q,mode:'insensitive'}}));}}
    if(query.status){const key=type==='candidates'?'stage':'status';if(key in ((cfg.schema as any).shape??{})||['expenses','travel','exit'].includes(type))where[key]=String(query.status).slice(0,60);}
    if(type==='support'&&restrictedRoles.has(ctx.user.role.code))throw new ForbiddenException('Contact your HR administrator for company support tickets.');
    if(type==='goals'&&query.employeeId){const employeeId=id.parse(query.employeeId);await assertEmployee(this.db,ctx,employeeId);where.employeeId=employeeId;}
    if(recordId)where.id=id.parse(recordId);
    const model=(this.db as any)[cfg.model];
    if(method==='GET'){
      if(type==='goals'){
        const company=await this.db.tenant.findUniqueOrThrow({where:{id:tid},select:{timezone:true}}),today=new Date(localDate(new Date(),company.timezone)+'T00:00:00.000Z');
        const baseWhere={tenantId:tid,...(scope?{employeeId:{in:scope}}:{})};
        if(query.overdue==='1'){where.status='ACTIVE';where.dueDate={lt:today};}
        const take=Math.min(100,Math.max(1,Number(query.pageSize)||12)),page=Math.max(1,Number(query.page)||1);
        const orderBy:Prisma.GoalOrderByWithRelationInput[]=query.sort==='due'?[{dueDate:'asc'},{id:'asc'}]:[{createdAt:'desc'},{id:'desc'}];
        const [items,total,summary,overdue]=await Promise.all([this.db.goal.findMany({where,orderBy,take,skip:(page-1)*take}),this.db.goal.count({where}),this.db.goal.groupBy({by:['status'],where:baseWhere,_count:{_all:true}}),this.db.goal.count({where:{...baseWhere,status:'ACTIVE',dueDate:{lt:today}}})]);
        const people=await this.db.employee.findMany({where:{tenantId:tid,id:{in:[...new Set(items.map(r=>r.employeeId))]}},select:{id:true,firstName:true,lastName:true,employeeCode:true,designation:true,photo:true}});
        return {items:items.map(row=>({...row,employee:people.find(p=>p.id===row.employeeId)??null,overdue:row.status==='ACTIVE'&&row.dueDate<today})),total,page,pageSize:take,summary:{total:summary.reduce((n,r)=>n+r._count._all,0),active:summary.find(r=>r.status==='ACTIVE')?._count._all??0,completed:summary.find(r=>r.status==='COMPLETED')?._count._all??0,cancelled:summary.find(r=>r.status==='CANCELLED')?._count._all??0,overdue}};
      }
      const take=Math.min(500,Math.max(1,Number(query.pageSize)||100)),page=Math.max(1,Number(query.page)||1);
      const orderBy=cfg.resource==='organization'&&query.sort==='name'?[{name:'asc'},{id:'asc'}]:[{createdAt:'desc'},{id:'desc'}];
      const [items,total]=await Promise.all([model.findMany({where,orderBy,take,skip:(page-1)*take}),model.count({where})]);
      if(type==='teams'){const counts=await this.db.employee.groupBy({by:['teamId'],where:{tenantId:tid,deletedAt:null,teamId:{in:items.map((r:any)=>r.id)}},_count:{_all:true}});return {items:items.map((row:any)=>({...row,memberCount:counts.find(c=>c.teamId===row.id)?._count._all??0})),total,page,pageSize:take};}
      if(type==='candidates')return {items:items.map((row:any)=>this.candidateRecord(ctx,row)),total,page,pageSize:take};
      if(type==='devices')return {items:items.map((row:any)=>{const{apiSecretHash,...safe}=row;return safe;}),total,page,pageSize:take};
      return {items:['expenses','travel'].includes(type)?await approvalRows(this.db,tid,type,items):items,total,page,pageSize:take};
    }
    return this.db.$transaction(async tx=>{
      if(type==='devices')await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${tid}::uuid FOR UPDATE`;
      if(recordId&&['assets','courses','goals','candidates'].includes(type)){const tableName=type==='assets'?'assets':type==='goals'?'goals':type==='candidates'?'candidates':'courses';await tx.$queryRawUnsafe(`SELECT id FROM ${tableName} WHERE id = $1::uuid AND tenant_id = $2::uuid FOR UPDATE`,recordId,tid);}
      const table=(tx as any)[cfg.model];const before=recordId?await table.findFirst({where}):null;
      if(recordId&&!before)throw new NotFoundException('Record not found.');
      if(method==='DELETE'&&type==='candidates'&&before?.convertedEmployeeId)throw new ConflictException('A candidate linked to an employee cannot be deleted.');
      if(method==='DELETE'){if(type==='devices'&&await tx.attendancePunch.count({where:{tenantId:tid,deviceId:recordId}}))throw new ConflictException('This device has recorded punches and cannot be deleted. Existing attendance history must be retained.');if(type==='assets')await recordAssetEvent(tx,ctx,before,null);if(type==='courses'&&await tx.courseEnrollment.count({where:{tenantId:tid,courseId:recordId}}))throw new ConflictException('A course with enrollments cannot be deleted. Cancel it instead.');await this.assertMasterNotInUse(tx,tid,type,recordId!,before);await table.delete({where:{id:recordId}});await audit(tx,ctx,'DELETED',type,recordId,before);return {ok:true};}
      let values=body;
      if(type==='devices'){
        const parsed=z.object({expectedSettings:z.record(z.string(),z.unknown()).optional()}).passthrough().parse(body),{expectedSettings,...rest}=parsed;values=rest;
        if(before&&expectedSettings){const keys=['name','vendor','model','serialNumber','connectionMode','host','port','branchId','timezone'];if(keys.some(key=>(expectedSettings[key]??null)!==(before[key]??null)))throw new ConflictException('Device settings changed. Reopen the device before saving your edits.');}
      }
      if(type==='goals'){const parsed=z.object({expectedUpdatedAt:z.iso.datetime().optional()}).passthrough().parse(body);const {expectedUpdatedAt,...rest}=parsed;values=rest;if(before&&expectedUpdatedAt&&+before.updatedAt!==+new Date(expectedUpdatedAt))throw new ConflictException('This goal changed since you opened it. Close the form and reopen the latest goal.');}
      const input=cfg.schema.parse(values) as any;
      if(type==='candidates'&&before?.convertedEmployeeId&&input.stage!=='HIRED')throw new ConflictException('A candidate linked to an employee must remain Hired.');
      if(type==='assets'&&input.employeeId===undefined)input.employeeId=null;
      await this.references(tx,ctx,input,{...(cfg.employeeScoped?{employeeId:'employee'}:{}),...cfg.references});
      if(type==='calendar'&&input.kind==='ROSTER_OFF'){
        const shift=await tx.shift.findFirst({where:{tenantId:tid,id:input.shiftId}});
        if(!shift)throw new BadRequestException('Select a valid shift for roster off.');
        const quota=Math.max(0,Number(shift.monthlyFlexibleOffDays??0));
        if(!quota)throw new BadRequestException('This shift does not allow flexible monthly roster-off days.');
        const month=input.date.toISOString().slice(0,7),first=new Date(month+'-01T00:00:00.000Z'),next=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,1));
        const duplicate=await tx.calendarEvent.findFirst({where:{tenantId:tid,kind:'ROSTER_OFF',shiftId:shift.id,date:input.date,...(recordId?{id:{not:recordId}}:{})}});
        if(duplicate)throw new ConflictException('This shift already has a roster off on that date.');
        const used=await tx.calendarEvent.count({where:{tenantId:tid,kind:'ROSTER_OFF',shiftId:shift.id,date:{gte:first,lt:next},...(recordId?{id:{not:recordId}}:{})}});
        if(used>=quota)throw new BadRequestException(`This shift allows ${quota} flexible roster-off day(s) per month. Remove another roster off or increase the shift allowance.`);
      }
      if(ctx.user.role.code==='EMPLOYEE'&&input.employeeId!==ctx.user.employeeId)throw new ForbiddenException();
      if(type==='courses'&&before&&input.capacity<await tx.courseEnrollment.count({where:{tenantId:tid,courseId:before.id,status:{not:'CANCELLED'}}}))throw new ConflictException('Capacity cannot be lower than active enrollments.');
      if(type==='goals'&&input.progress>input.target)throw new BadRequestException('Progress cannot exceed the target.');
      if(type==='goals'&&input.status==='COMPLETED'&&input.progress!==input.target)throw new BadRequestException('A completed goal must reach its target.');
      if(type==='devices'){
        if(!input.timezone||!(()=>{try{new Intl.DateTimeFormat('en-IN',{timeZone:input.timezone});return true}catch{return false}})())throw new BadRequestException('Select a valid timezone.');
        if(['LAN_PULL','WIFI_LAN'].includes(input.connectionMode)&&!input.host)throw new BadRequestException('LAN / Wi-Fi devices require a host or IP address.');
        const mobile=input.connectionMode==='EMPLOYEE_APP'||input.vendor==='TCW_MOBILE';
        if(mobile){const existing=await tx.attendanceDevice.findFirst({where:{tenantId:tid,connectionMode:'EMPLOYEE_APP',...(before?{id:{not:before.id}}:{})}});if(existing)throw new ConflictException('TCW Employee Mobile App attendance is already enabled for this company.');Object.assign(input,{vendor:'TCW_MOBILE',connectionMode:'EMPLOYEE_APP',model:'TCW Employee Face Scan',serialNumber:'TCW-EMPLOYEE-APP',host:'',port:443});}
      }
      if(type==='devices'&&!before){
        if(input.connectionMode==='EMPLOYEE_APP'||input.vendor==='TCW_MOBILE'){
          const existingMobile=await tx.attendanceDevice.findFirst({where:{tenantId:tid,connectionMode:'EMPLOYEE_APP'}});
          if(existingMobile)throw new ConflictException('TCW Employee Mobile App attendance is already enabled for this company.');
          const after=await table.create({data:{tenantId:tid,...input,vendor:'TCW_MOBILE',connectionMode:'EMPLOYEE_APP',model:input.model||'TCW Employee Face Scan',host:'',port:443,status:'READY'}});
          await tx.deviceSyncLog.create({data:{tenantId:tid,deviceId:after.id,action:'MOBILE_APP_ENABLED',message:'TCW Employee Mobile App Face Scan attendance enabled.'}});
          const{apiSecretHash:_hash,...safe}=after;await audit(tx,ctx,'CREATED',type,after.id,before,safe);return safe;
        }
        const pushSecret=randomBytes(24).toString('base64url');
        const apiSecretHash=createHash('sha256').update(pushSecret).digest('hex');
        const after=await table.create({data:{tenantId:tid,...input,apiSecretHash,apiSecretHint:pushSecret.slice(-6),status:'AWAITING_CONNECTION'}});
        await tx.deviceSyncLog.create({data:{tenantId:tid,deviceId:after.id,action:'DEVICE_CREATED',message:'Device registered. Cloud push receiver is awaiting its first event.'}});
        const{apiSecretHash:_hash,...safe}=after;await audit(tx,ctx,'CREATED',type,after.id,before,safe);return {...safe,pushSecret,pushPath:'/api/biometric/push',legacyPushPath:'/api/biometric/biomax/push'};
      }
      if(type==='support'&&!before){
        const priorityMinutes:Record<string,number>={URGENT:120,HIGH:480,NORMAL:1440,LOW:2880};
        const ticketNumber=`TCW-${new Date().toISOString().slice(0,10).replaceAll('-','')}-${randomBytes(3).toString('hex').toUpperCase()}`;
        const slaDueAt=new Date(Date.now()+(priorityMinutes[input.priority]??1440)*60000);
        const after=await table.create({data:{tenantId:tid,...input,ticketNumber,slaDueAt}});
        await tx.supportTicketMessage.create({data:{tenantId:tid,ticketId:after.id,authorId:ctx.user.id,authorScope:'TENANT',authorName:ctx.user.name,message:input.message}});
        const notice=await tx.notification.create({data:{tenantId:tid,userId:ctx.user.id,title:`Support ticket ${ticketNumber} created`,message:`${input.subject} · ${input.priority} priority. TCW Support will update this ticket here.`}});sendPush(this.db,{tenantId:tid,userId:ctx.user.id,title:notice.title,body:notice.message,url:'/support',tag:'tcw-'+notice.id}).catch(()=>{});
        await audit(tx,ctx,'SUPPORT_TICKET_CREATED','support',after.id,before,after);return after;
      }
      const after=before?await table.update({where:{id:recordId},data:input}):await table.create({data:{tenantId:tid,...input}});
      if(type==='assets')await recordAssetEvent(tx,ctx,before,after);
      if(!before&&['expenses','travel'].includes(type))await createApproval(tx,tid,type,after);
      await audit(tx,ctx,before?'UPDATED':'CREATED',type,after.id,before,after);if(type==='devices'){const{apiSecretHash,...safe}=after;return safe;}return type==='candidates'?this.candidateRecord(ctx,after):after;
    });
  }
  private candidateRecord(ctx:Context,row:any){
    const {convertedEmployeeId,...candidate}=row;
    return {...candidate,converted:!!convertedEmployeeId,...(hasPermission(ctx.user.role.permissions,'employees','VIEW')&&!restrictedRoles.has(ctx.user.role.code)?{convertedEmployeeId}:{})};
  }
  async supportMessages(ctx:Context,ticketId:string,method:string,body?:unknown){
    const ticketKey=id.parse(ticketId),isPlatform=ctx.user.role.scope==='PLATFORM';
    if(isPlatform){platform(ctx);requirePermission(ctx,'support',method==='GET'?'VIEW':'EDIT');}
    else{requirePermission(ctx,'support',method==='GET'?'VIEW':'CREATE');if(restrictedRoles.has(ctx.user.role.code))throw new ForbiddenException('Contact your HR administrator for company support tickets.');}
    const ticket=await this.db.supportTicket.findFirst({where:{id:ticketKey,...(!isPlatform?{tenantId:tenant(ctx)}:{})}});if(!ticket)throw new NotFoundException('Support ticket not found.');
    if(method==='GET')return {items:await this.db.supportTicketMessage.findMany({where:{ticketId:ticket.id,tenantId:ticket.tenantId,...(!isPlatform?{internal:false}:{})},orderBy:{createdAt:'asc'},take:500})};
    if(method!=='POST')throw new BadRequestException('Unsupported ticket message operation.');
    const input=z.object({message:z.string().trim().min(1).max(5000),internal:z.boolean().optional().default(false)}).strict().parse(body);const internal=isPlatform?input.internal:false;
    return this.db.$transaction(async tx=>{
      const row=await tx.supportTicketMessage.create({data:{tenantId:ticket.tenantId,ticketId:ticket.id,authorId:ctx.user.id,authorScope:isPlatform?'PLATFORM':'TENANT',authorName:ctx.user.name,message:input.message,internal}});
      const after=await tx.supportTicket.update({where:{id:ticket.id},data:{status:!isPlatform&&ticket.status==='RESOLVED'?'OPEN':ticket.status,closedAt:!isPlatform&&ticket.status==='RESOLVED'?null:ticket.closedAt}});
      if(isPlatform&&!internal){const requester=await tx.supportTicketMessage.findFirst({where:{tenantId:ticket.tenantId,ticketId:ticket.id,authorScope:'TENANT',authorId:{not:null}},orderBy:{createdAt:'asc'},select:{authorId:true}});if(requester?.authorId){const notice=await tx.notification.create({data:{tenantId:ticket.tenantId,userId:requester.authorId,title:`Support ticket ${ticket.ticketNumber} replied`,message:input.message.slice(0,300)}});sendPush(this.db,{tenantId:ticket.tenantId,userId:requester.authorId,title:notice.title,body:notice.message,url:'/support',tag:'tcw-'+notice.id}).catch(()=>{});}}
      await audit(tx,ctx,isPlatform?'TICKET_SUPPORT_REPLY':'TICKET_CUSTOMER_REPLY','support',ticket.id,ticket,after);return row;
    });
  }
  async employeeAppAccess(ctx:Context,employeeId:string,method:string,body:unknown,requestReset:(email:string,companyCode:string)=>Promise<unknown>){
    const tid=tenant(ctx);requirePermission(ctx,'employees',method==='GET'?'VIEW':'EDIT');if(method!=='GET')requirePermission(ctx,'users','MANAGE');
    const employee=await this.db.employee.findFirst({where:{id:id.parse(employeeId),tenantId:tid,deletedAt:null},select:{id:true,employeeCode:true,firstName:true,lastName:true,email:true,phone:true,status:true}});
    if(!employee)throw new NotFoundException('Employee not found.');
    const [existing,faceProfile]=await Promise.all([
      this.db.user.findFirst({where:{tenantId:tid,employeeId:employee.id},include:{role:true}}),
      this.db.employeeFaceProfile.findUnique({where:{tenantId_employeeId:{tenantId:tid,employeeId:employee.id}},select:{enrolledAt:true,templateVersion:true,sampleCount:true,status:true,approvedAt:true}})
    ]);
    const safe=(user:any)=>user?{id:user.id,name:user.name,email:user.email,loginId:user.loginId,active:user.active,mustChangePassword:user.mustChangePassword,role:user.role?.code??'',createdAt:user.createdAt,updatedAt:user.updatedAt}:null;
    const faceEnrollment=faceEnrollmentSummary(faceProfile);
    if(method==='GET'){const company=await this.db.tenant.findUnique({where:{id:tid},select:{code:true}});return {employee,user:safe(existing),faceEnrollment,companyCode:company?.code??'',employeePortal:'https://employee.techcyberwarrior.in/login'};}
    if(method!=='POST')throw new BadRequestException('Unsupported Employee App access operation.');
    const input=z.object({operation:z.enum(['CREATE','RESET_PASSWORD','SET_ACTIVE','RESET_FACE']),password:password.optional(),active:z.boolean().optional()}).strict().parse(body);
    if(input.operation==='CREATE'&&existing)throw new ConflictException('Employee App access already exists for this employee.');
    if(input.operation!=='CREATE'&&!existing)throw new NotFoundException('Create Employee App access first.');
    const company=await this.db.tenant.findUniqueOrThrow({where:{id:tid},select:{name:true,code:true}});
    if(input.operation==='RESET_PASSWORD'){
      if(input.password)throw new BadRequestException('Send a password reset link to the employee’s account email.');
      if(!existing?.active)throw new BadRequestException('Enable Employee App access before sending a password reset.');
      await requestReset(existing.email,company.code);
      return {ok:true};
    }
    const generatedPassword=input.operation==='CREATE'&&!input.password?temporaryPassword8():null;
    const newPassword=input.operation==='CREATE'?(input.password??generatedPassword??undefined):undefined;
    const loginUrl=new URL('/login',process.env.EMPLOYEE_URL??'https://employee.techcyberwarrior.in').toString();
    const installUrl=new URL('/login?install=1',process.env.EMPLOYEE_URL??'https://employee.techcyberwarrior.in').toString();
    return this.db.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM employees WHERE tenant_id=${tid}::uuid AND id=${employee.id}::uuid FOR UPDATE`;
      if(input.operation==='RESET_FACE'||(input.operation==='SET_ACTIVE'&&!input.active))await closeFieldSessions(tx,tid,employee.id,'EMPLOYEE_ACCESS_CHANGED');
      let user:any=existing;
      if(input.operation==='RESET_FACE'){
        const beforeFace=await tx.employeeFaceProfile.findUnique({where:{tenantId_employeeId:{tenantId:tid,employeeId:employee.id}},select:{id:true,enrolledAt:true,templateVersion:true,sampleCount:true}});
        await tx.employeeBiometricDevice.updateMany({where:{tenantId:tid,employeeId:employee.id},data:{status:'REVOKED'}});
        await tx.employeeFaceProfile.deleteMany({where:{tenantId:tid,employeeId:employee.id}});
        if(existing)await tx.session.deleteMany({where:{userId:existing.id}});
        await audit(tx,ctx,'EMPLOYEE_FACE_RESET','employees',employee.id,beforeFace??undefined,{employeeCode:employee.employeeCode});
        return {employee,user:safe(existing),faceEnrollment:{enrolled:false},companyCode:company?.code??'',employeePortal:loginUrl};
      }
      if(input.operation==='CREATE'){
        const role=await tx.role.findUnique({where:{code:'EMPLOYEE'}});if(!role||role.scope!=='TENANT')throw new BadRequestException('Employee role is not configured.');
        const duplicateEmail=await tx.user.findFirst({where:{tenantId:tid,email:employee.email.toLowerCase()}});if(duplicateEmail?.employeeId===employee.id)throw new ConflictException('Employee App access already exists for this employee.');if(duplicateEmail)throw new ConflictException('This email already belongs to another login inside this company. Use a different employee email.');
        await assertAccountEmailAvailable(tx,employee.email.toLowerCase(),{tenantId:tid});
        const loginId=await allocateShortLoginId(tx as unknown as Database,tid);
        user=await tx.user.create({data:{tenantId:tid,name:`${employee.firstName} ${employee.lastName}`.trim(),email:employee.email.toLowerCase(),loginId,roleId:role.id,employeeId:employee.id,active:true,passwordHash:await hashPassword(newPassword!),mustChangePassword:true},include:{role:true}});
        await audit(tx,ctx,'EMPLOYEE_APP_ACCESS_CREATED','users',user.id,undefined,{employeeId:employee.id,employeeCode:employee.employeeCode,email:user.email});
      }else{
        if(input.active===undefined)throw new BadRequestException('Choose whether Employee App access should be active.');
        user=await tx.user.update({where:{id:existing!.id},data:{active:input.active},include:{role:true}});
        if(!input.active)await tx.session.deleteMany({where:{userId:user.id}});
        await audit(tx,ctx,input.active?'EMPLOYEE_APP_ACCESS_ENABLED':'EMPLOYEE_APP_ACCESS_DISABLED','users',user.id,existing,{employeeId:employee.id});
      }
      if(newPassword){
        await tx.outbox.create({data:{tenantId:tid,kind:'EMAIL',payload:{type:'EMPLOYEE_LOGIN',to:employee.email,subject:'Your TCW Employee account and app access',company:company?.name??'Your company',employeeName:`${employee.firstName} ${employee.lastName}`.trim(),companyCode:company?.code??'',loginId:user.loginId,employeeCode:employee.employeeCode,tempPassword:newPassword,loginUrl,installUrl,text:`Your TCW Employee account is ready.\n\nCompany: ${company?.name??'Your company'}\nCompany Code: ${company?.code??''}\nUser ID: ${user.loginId}\nEmployee ID: ${employee.employeeCode}\nTemporary password: ${newPassword}\n\nSign in: ${loginUrl}\nOpen/install the Employee app: ${installUrl}\n\nOn Android, open the app link and choose “Install app” in the browser. On iPhone, open it in Safari, tap Share, then Add to Home Screen. You will be asked to create a new password after your first sign-in. Your company has enabled employee self-service features such as attendance, leave and profile requests.`}}});
        if(employee.phone)await tx.outbox.create({data:{tenantId:tid,kind:'SMS',payload:{to:employee.phone,template:'EMPLOYEE_LOGIN',company:company?.name??'Your company',companyCode:company?.code??'',employeeCode:employee.employeeCode,loginId:user.loginId,loginUrl,text:`TCW Employee app: User ID ${user.loginId}. Install/open: ${installUrl}. Sign in with your temporary password sent to your company email.`}}});
      }
      const currentFace=await tx.employeeFaceProfile.findUnique({where:{tenantId_employeeId:{tenantId:tid,employeeId:employee.id}},select:{enrolledAt:true,templateVersion:true,sampleCount:true,status:true,approvedAt:true}});
      return {employee,user:safe(user),faceEnrollment:faceEnrollmentSummary(currentFace),companyCode:company?.code??'',employeePortal:loginUrl,...(generatedPassword?{temporaryPassword:generatedPassword}:{})};
    });
  }

  async users(ctx:Context,method:string,body?:unknown,recordId?:string){
    const tid=tenant(ctx);requirePermission(ctx,'users',method==='GET'?'VIEW':'MANAGE');
    if(method==='GET'){
      const [items,founder]=await Promise.all([
        this.db.user.findMany({where:{tenantId:tid,role:{code:{notIn:['EMPLOYEE','MANAGER','TEAM_LEADER']}}},select:{id:true,name:true,email:true,loginId:true,active:true,employeeId:true,role:{select:{code:true,name:true,scope:true}},createdAt:true}}),
        findCompanyFounder(this.db,tid),
      ]);
      return {items:items.map(user=>({...user,isCompanyOwner:user.role.code==='COMPANY_OWNER'||user.id===founder?.id}))};
    }
    if(method==='DELETE')return deleteCompanyUser(this.db,ctx,recordId,body);
    const input=z.object({name:z.string().min(1).max(200),email:z.email().transform(v=>v.toLowerCase()).optional(),loginId:z.string().trim().min(3).max(80).regex(/^[A-Za-z0-9._-]+$/).optional(),currentPassword:z.string().min(1).max(128).optional(),mobile:signupPhone.optional(),role:z.string(),employeeId:id.nullable().optional(),active:z.boolean().default(true)}).strict().parse(body);
    const role=await this.db.role.findUnique({where:{code:input.role}});
    if(!role||role.scope!=='TENANT')throw new BadRequestException('Invalid company role.');
    if(['EMPLOYEE','MANAGER','TEAM_LEADER'].includes(input.role))throw new BadRequestException('Employee access is managed from People → Employee App Access.');
    if(input.employeeId)throw new BadRequestException('Linked employee accounts are managed from People → Employee App Access.');
    if(recordId===ctx.user.id&&(!input.active||input.role!=='COMPANY_OWNER'))throw new BadRequestException('You cannot remove your own owner access.');
    if(!recordId){
      if(!input.currentPassword)throw new BadRequestException('Enter your current password.');
      if(!input.mobile)throw new BadRequestException('Enter the new user’s WhatsApp number with country code.');
      await confirmUserCreator(this.db,ctx,input.currentPassword);
    }else if(input.mobile||input.currentPassword){
      throw new BadRequestException('The user can update their contacts from My profile.');
    }
    const temporaryPassword=recordId?null:temporaryPassword8();
    const passwordHash=temporaryPassword?await hashPassword(temporaryPassword):null;
    return this.db.$transaction(async tx=>{
      const before=recordId?await tx.user.findFirst({where:{id:id.parse(recordId),tenantId:tid},include:{role:{select:{code:true}}}}):null;
      if(recordId&&!before)throw new NotFoundException();
      if(before&&input.email&&before.email.toLowerCase()!==input.email)
        throw new BadRequestException('The account owner must verify a new email address in My profile.');
      const email=before?.email??input.email;
      if(!email)throw new BadRequestException('Email address is required to create an account.');
      if(!before){
        await assertAccountEmailAvailable(tx,email,{tenantId:tid});
        if(!await accountMobileAvailable(tx,input.mobile!))throw new ConflictException('Another account already uses this mobile number.');
      }
      const resolvedLoginId=before?(input.loginId?.toUpperCase()??before.loginId):(input.loginId?.toUpperCase()??await allocateShortLoginId(tx as unknown as Database,tid));
      const data={tenantId:tid,name:input.name,loginId:resolvedLoginId,roleId:role.id,employeeId:input.employeeId,active:input.active};
      const after=before?await tx.user.update({where:{id:before.id},data}):await tx.user.create({data:{...data,email,passwordHash:passwordHash!,mustChangePassword:true,onboardingMobile:input.mobile}});
      if(before)await tx.session.deleteMany({where:{userId:before.id}});
      if(temporaryPassword){
        const company=await tx.tenant.findUnique({where:{id:tid}});
        const loginUrl=new URL('/login',process.env.WEB_URL??'http://localhost:3000').toString();
        await tx.outbox.create({data:{tenantId:tid,kind:'EMAIL',payload:{type:'HR_USER_LOGIN',to:email,subject:`Welcome to ${company?.name??'TCW HR Software'} — your login details`,name:input.name,company:company?.name??'your company',companyCode:company?.code??'',loginId:resolvedLoginId,tempPassword:temporaryPassword,loginUrl,installUrl:new URL('/login?install=1',process.env.WEB_URL??'https://hr.techcyberwarrior.in').toString(),text:`Welcome to ${company?.name??'TCW HR Software'}, ${input.name}. Your HR account is ready. Company Code: ${company?.code??''}. Login ID: ${resolvedLoginId}. Temporary Password: ${temporaryPassword}. Desktop: ${loginUrl}. Install app: ${new URL('/login?install=1',process.env.WEB_URL??'https://hr.techcyberwarrior.in').toString()}. At first sign-in, verify your email and WhatsApp number and create a new password.`}}});
      }
      await audit(tx,ctx,before?'USER_UPDATED':'USER_CREATED','users',after.id,undefined,{role:input.role});
      return {id:after.id,name:after.name,email:after.email,loginId:after.loginId,active:after.active};
    });
  }
  async platformResource(ctx:Context,type:string,method:string,recordId?:string,body?:unknown,query:any={}){
    platform(ctx);const resource=type==='companies'||type==='trials'?'tenants':type==='leads'?'sales':type==='invoices'||type==='payments'?'billing':type;
    requirePermission(ctx,resource,method==='GET'?'VIEW':method==='POST'?'CREATE':method==='DELETE'?'DELETE':'EDIT');
    if(type==='trials'){
      if(method==='GET')return this.trialRows();
      if(method==='PATCH'&&recordId){
        const input=z.object({followupStatus:z.enum(['PENDING','CALL_DUE','CONTACTED','NO_ANSWER','FOLLOW_UP','INTERESTED','NOT_INTERESTED']),nextFollowupAt:z.iso.datetime().nullable().optional(),notes:z.string().trim().max(4000).default(''),contactPhone:z.string().trim().max(30).default('')}).strict().parse(body);
        return this.db.$transaction(async tx=>{
          const before=await tx.tenant.findUnique({where:{id:id.parse(recordId)}});if(!before)throw new NotFoundException('Trial company not found.');
          const profile=this.object(before.profile),now=new Date(),nextProfile={...profile,ownerPhone:input.contactPhone||profile.ownerPhone||'',trialFollowupStatus:input.followupStatus,trialFollowupNotes:input.notes,trialNextFollowupAt:input.nextFollowupAt??null,...(['CONTACTED','NO_ANSWER','FOLLOW_UP','INTERESTED','NOT_INTERESTED'].includes(input.followupStatus)?{trialLastContactedAt:now.toISOString()}: {})};
          const after=await tx.tenant.update({where:{id:before.id},data:{profile:nextProfile}});
          const owner=await tx.user.findFirst({where:{tenantId:before.id},include:{role:true},orderBy:{createdAt:'asc'}});
          const lead=await tx.lead.findFirst({where:{OR:[{notes:{contains:before.code}},{company:before.name,...(owner?.email?{email:owner.email}:{})}]},orderBy:{createdAt:'desc'}});
          if(lead){const stage=input.followupStatus==='NOT_INTERESTED'?'LOST':input.followupStatus==='INTERESTED'?'NEGOTIATION':input.followupStatus==='CONTACTED'||input.followupStatus==='NO_ANSWER'||input.followupStatus==='FOLLOW_UP'?'CONTACTED':lead.stage;const stamp=`[${now.toISOString().slice(0,10)} ${input.followupStatus}]`;const note=input.notes?`${lead.notes}${lead.notes?'\n':''}${stamp} ${input.notes}`:lead.notes;await tx.lead.update({where:{id:lead.id},data:{phone:input.contactPhone||lead.phone,stage,nextFollowup:input.nextFollowupAt?new Date(input.nextFollowupAt):null,notes:note.slice(0,4000)}});}
          await audit(tx,ctx,'TRIAL_FOLLOWUP_UPDATED','trials',before.id,before,after);return after;
        });
      }
      throw new NotFoundException();
    }
    const modelMap:Record<string,string>={companies:'tenant',plans:'plan',leads:'lead',invoices:'invoice',payments:'payment',support:'supportTicket'};
    const model=modelMap[type];if(!model)throw new NotFoundException();
    if(method==='GET'){
      if(type==='companies'||type==='invoices')await syncCompanyAccess(this.db);
      const companyWhere:any={};if(type==='companies'){if(query.q){const q=String(query.q).trim().slice(0,100);companyWhere.OR=[{name:{contains:q,mode:'insensitive'}},{code:{contains:q,mode:'insensitive'}}];}if(query.status)companyWhere.status=z.enum(['TRIAL','ACTIVE','SUSPENDED','EXPIRED','ARCHIVED']).parse(query.status);}
      const companyPage=Math.max(1,Number(query.page)||1),companyTake=Math.min(500,Math.max(1,Number(query.pageSize)||500));
      const items=await(this.db as any)[model].findMany({orderBy:[{createdAt:'desc'},{id:'desc'}],take:type==='companies'?companyTake:500,...(type==='companies'?{where:companyWhere,skip:(companyPage-1)*companyTake}:{})});
      if(type==='support'){
        const tenantIds:string[]=[...new Set<string>(items.map((r:any)=>String(r.tenantId)).filter(Boolean))];
        const companies=tenantIds.length?await this.db.tenant.findMany({where:{id:{in:tenantIds}},select:{id:true,name:true,code:true}}):[];
        const byId=new Map(companies.map(c=>[c.id,c]));
        return {items:items.map((r:any)=>({...r,company:byId.get(r.tenantId)??null}))};
      }
      if(type==='payments'){
        const tenants=await this.db.tenant.findMany({select:{id:true,name:true,profile:true}});
        const pending=tenants.flatMap((t:any)=>{const proof=(t.profile as any)?.pendingPaymentProof;if(!proof||proof.status!=='AWAITING_VERIFICATION')return [];return [{id:'pending-'+t.id,tenantId:t.id,tenantName:t.name,invoiceId:proof.invoiceId,amount:Number(proof.amount??0),reference:String(proof.utr??''),date:proof.submittedAt,status:'AWAITING_VERIFICATION',pendingProof:true}]});
        return {items:[...pending,...items]};
      }
      if(type!=='companies')return {items};
      const [invoices,total]=await Promise.all([this.db.invoice.findMany({where:{tenantId:{in:items.map((r:any)=>r.id)}},select:{tenantId:true,total:true,paidAmount:true,status:true,dueDate:true}}),this.db.tenant.count({where:companyWhere})]);
      return {total,page:companyPage,pageSize:companyTake,items:items.map((company:any)=>{const billing=invoices.filter(i=>i.tenantId===company.id);return {...company,outstandingBalance:billing.reduce((sum,i)=>sum+Math.max(0,i.total-i.paidAmount),0),overdueInvoices:billing.filter(i=>i.status==='OVERDUE').length,suspensionReason:(company.profile as any)?.suspensionReason??null};})};
    }
    if(type==='companies'&&method==='POST'){
      const input=tenantSchema.parse(body);
      const slug=input.name.toUpperCase().replace(/[^A-Z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,12)||'COMPANY';
      let code='';
      for(let i=0;i<20;i++){const candidate=`TCW-${slug}-${String(Math.floor(Math.random()*10000)).padStart(4,'0')}`;if(!await this.db.tenant.findUnique({where:{code:candidate}})){code=candidate;break;}}
      if(!code)throw new ConflictException('Unable to generate a unique company code. Try again.');
      const tempPassword=temporaryPassword8();
      const passwordHash=await hashPassword(tempPassword);
      const trialDays=Math.max(1,Math.min(30,Number(process.env.TRIAL_DAYS??3)||3));
      const trialEndsAt=new Date(Date.now()+trialDays*86400000);
      return this.db.$transaction(async tx=>{
        const company=await tx.tenant.create({data:{name:input.name,code,plan:input.plan,employeeLimit:input.employeeLimit,status:'TRIAL',expiresAt:trialEndsAt,profile:{trialDays,trialStartedAt:new Date().toISOString(),trialOriginalEndsAt:trialEndsAt.toISOString(),trialFollowupStatus:'PENDING',trialNextFollowupAt:trialEndsAt.toISOString(),signupSource:'ADMIN_CREATED',ownerPhone:input.ownerPhone}}});
        const loginId=await allocateShortLoginId(tx as unknown as Database,company.id);
        const role=await tx.role.findUniqueOrThrow({where:{code:'COMPANY_OWNER'}});
        const mobile=signupPhone.safeParse(input.ownerPhone);
        await assertSignupContactAvailability(tx,input.ownerEmail,mobile.success?mobile.data:null);
        const owner=await tx.user.create({data:{tenantId:company.id,name:input.ownerName,email:input.ownerEmail,loginId,passwordHash,roleId:role.id,mustChangePassword:true}});
        await tx.lead.create({data:{company:input.name,contactName:input.ownerName,email:input.ownerEmail,phone:input.ownerPhone,stage:'DEMO',value:0,nextFollowup:trialEndsAt,notes:`Admin-created ${trialDays}-day trial · ${code}`}});
        await tx.leaveType.createMany({data:[{tenantId:company.id,name:'Annual leave',annualDays:12},{tenantId:company.id,name:'Sick leave',annualDays:6},{tenantId:company.id,name:'Casual leave',annualDays:6}]});
        await tx.notification.create({data:{tenantId:company.id,userId:owner.id,title:'Welcome to TCW HR Software',message:`Your ${trialDays}-day trial is active until ${trialEndsAt.toISOString().slice(0,10)}.`}});
        const loginUrl=new URL('/login',process.env.WEB_URL??'http://localhost:3000').toString();
        await tx.outbox.create({data:{tenantId:company.id,kind:'EMAIL',payload:{to:input.ownerEmail,subject:'Your TCW HR Software trial login',tempPassword:tempPassword,text:`Company Code: ${code}. User ID: ${loginId}. Temporary Password: ${tempPassword}. Login: ${loginUrl}. Change the temporary password after first sign in.`}}});
        if(input.ownerPhone)await tx.outbox.create({data:{tenantId:company.id,kind:'SMS',payload:{to:input.ownerPhone,template:'TRIAL_LOGIN',company:input.name,companyCode:code,loginId,tempPassword,loginUrl,text:`TCW HR trial: Company ${code}, User ${loginId}, Temp Password ${tempPassword}. Login ${loginUrl}. Change password after first sign in.`}}});
        await audit(tx,ctx,'COMPANY_CREATED','tenants',company.id,undefined,company);
        return {company,credentials:{companyCode:code,loginId,email:input.ownerEmail,tempPassword,trialEndsAt}};
      });
    }
    if(type==='companies'&&recordId&&method==='DELETE'){
      const companyId=id.parse(recordId);
      return this.db.$transaction(async tx=>{
        await tx.$queryRaw`SELECT id FROM tenants WHERE id=${companyId}::uuid FOR UPDATE`;
        const before=await tx.tenant.findUnique({where:{id:companyId}});if(!before)throw new NotFoundException('Company not found.');
        if(await tx.billingCheckout.count({where:{tenantId:companyId,kind:'AUTOPAY',state:{notIn:['FAILED','ABANDONED','QUOTED']},OR:[{mandateStatus:null},{mandateStatus:{notIn:['cancelled','completed','expired']}}]}}))throw new BadRequestException('Cancel and reconcile all AutoPay mandates before permanently deleting this company.');
        const schedules=await tx.$queryRaw<{status:string}[]>`SELECT status FROM payroll_payment_schedules WHERE tenant_id=${companyId}::uuid FOR UPDATE`;
        if(schedules.some(schedule=>schedule.status==='RUNNING'))throw new ConflictException('Wait for the running payroll payment to finish before deleting this company.');
        const owner=await tx.user.findFirst({where:{tenantId:companyId},orderBy:{createdAt:'asc'},select:{email:true}});
        await tx.$queryRaw`SELECT set_config('app.raw_punch_delete_tenant', ${companyId}, true), set_config('app.allow_raw_punch_delete', 'on', true), set_config('app.audit_delete_tenant', ${companyId}, true), set_config('app.allow_audit_delete', 'on', true)`;
        const securityUsers=await tx.user.findMany({where:{tenantId:companyId},select:{id:true}});await tx.userSecurity.deleteMany({where:{userId:{in:securityUsers.map(u=>u.id)}}});
        // Close external mandates before purging local billing and company-scoped records.
        for(const model of ['salaryVersion','payrollLoan','loanInstallment','approvalPolicy','approvalRequest','courseEnrollment','assetEvent','employeeTask'] as const)await (tx as any)[model].deleteMany({where:{tenantId:companyId}});
        await tx.supportTicketMessage.deleteMany({where:{tenantId:companyId}});
        await tx.payrollPayout.deleteMany({where:{tenantId:companyId}});
        await tx.payrollPaymentSchedule.deleteMany({where:{tenantId:companyId}});
        await tx.companyPayoutConnectionVersion.deleteMany({where:{tenantId:companyId}});
        await tx.companyPayoutConnection.deleteMany({where:{tenantId:companyId}});
        await tx.payrollItem.deleteMany({where:{tenantId:companyId}});
        await tx.payrollAdjustment.deleteMany({where:{tenantId:companyId}});
        await tx.workforceConfig.deleteMany({where:{tenantId:companyId}});
        await tx.salaryContract.deleteMany({where:{tenantId:companyId}});
        await tx.payrollPayItem.deleteMany({where:{tenantId:companyId}});
        await tx.employeeTaxDeclaration.deleteMany({where:{tenantId:companyId}});
        await tx.leavePolicyDebit.deleteMany({where:{tenantId:companyId}});
        await tx.billingCharge.deleteMany({where:{tenantId:companyId}});
        await tx.billingCheckout.deleteMany({where:{tenantId:companyId}});
        await tx.payrollRun.deleteMany({where:{tenantId:companyId}});
        await tx.deviceEmployeeMap.deleteMany({where:{tenantId:companyId}});
        await tx.deviceSyncLog.deleteMany({where:{tenantId:companyId}});
        await tx.attendancePunch.deleteMany({where:{tenantId:companyId}});
        await tx.attendanceDaily.deleteMany({where:{tenantId:companyId}});
        await tx.attendancePeriodLock.deleteMany({where:{tenantId:companyId}});
        await tx.biometricChallenge.deleteMany({where:{tenantId:companyId}});
        await tx.employeeBiometricDevice.deleteMany({where:{tenantId:companyId}});
        await tx.employeeFaceProfile.deleteMany({where:{tenantId:companyId}});
        await tx.leaveRequest.deleteMany({where:{tenantId:companyId}});
        await tx.employeeExit.deleteMany({where:{tenantId:companyId}});
        await tx.expenseClaim.deleteMany({where:{tenantId:companyId}});
        await tx.travelRequest.deleteMany({where:{tenantId:companyId}});
        await tx.activityEvent.deleteMany({where:{tenantId:companyId}});
        await tx.goal.deleteMany({where:{tenantId:companyId}});
        await tx.asset.deleteMany({where:{tenantId:companyId}});
        await tx.candidate.deleteMany({where:{tenantId:companyId}});
        await tx.document.deleteMany({where:{tenantId:companyId}});
        await tx.payment.deleteMany({where:{tenantId:companyId}});
        const invoiceKeys=(await tx.invoice.findMany({where:{tenantId:companyId},select:{id:true}})).map(i=>'subscription-invoice:'+i.id);
        if(invoiceKeys.length)await tx.platformSetting.deleteMany({where:{key:{in:invoiceKeys}}});
        await tx.invoice.deleteMany({where:{tenantId:companyId}});
        await tx.supportTicket.deleteMany({where:{tenantId:companyId}});
        await tx.meghnaConversation.deleteMany({where:{tenantId:companyId}});
        await tx.notification.deleteMany({where:{tenantId:companyId}});
        await tx.outbox.deleteMany({where:{tenantId:companyId}});
        await tx.passwordReset.deleteMany({where:{tenantId:companyId}});
        await tx.pushSubscription.deleteMany({where:{tenantId:companyId}});
        await tx.session.deleteMany({where:{tenantId:companyId}});
        await tx.auditLog.deleteMany({where:{tenantId:companyId}});
        await tx.user.deleteMany({where:{tenantId:companyId}});
        await tx.appraisal.deleteMany({where:{tenantId:companyId}});
        await tx.appraisalCycle.deleteMany({where:{tenantId:companyId}});
        await tx.employee.deleteMany({where:{tenantId:companyId}});
        await tx.attendanceDevice.deleteMany({where:{tenantId:companyId}});
        await tx.leaveType.deleteMany({where:{tenantId:companyId}});
        await tx.calendarEvent.deleteMany({where:{tenantId:companyId}});
        await tx.salaryRule.deleteMany({where:{tenantId:companyId}});
        await tx.productivityRule.deleteMany({where:{tenantId:companyId}});
        await tx.course.deleteMany({where:{tenantId:companyId}});
        await tx.job.deleteMany({where:{tenantId:companyId}});
        await tx.team.deleteMany({where:{tenantId:companyId}});
        await tx.designation.deleteMany({where:{tenantId:companyId}});
        await tx.department.deleteMany({where:{tenantId:companyId}});
        await tx.costCenter.deleteMany({where:{tenantId:companyId}});
        await tx.location.deleteMany({where:{tenantId:companyId}});
        await tx.branch.deleteMany({where:{tenantId:companyId}});
        await tx.shift.deleteMany({where:{tenantId:companyId}});
        await tx.lead.deleteMany({where:{OR:[{notes:{contains:before.code}},{notes:{startsWith:'[TCW_COMPANY:'+companyId+']'}},{notes:{startsWith:'[CUSTOM_PLAN:'+companyId+']'}},...(owner?.email?[{company:before.name,email:owner.email}]:[])]}});
        await tx.tenant.delete({where:{id:companyId}});
        await audit(tx,ctx,'COMPANY_PERMANENTLY_DELETED','tenants',companyId,undefined,{permanent:true});
        return {ok:true,deleted:true,id:companyId};
      });
    }
    if(type==='companies'&&recordId){
      const input=z.object({status:z.enum(['TRIAL','ACTIVE','SUSPENDED','EXPIRED']),plan:z.enum(['STARTER','GROWTH','ENTERPRISE']),employeeLimit:z.number().int().min(1).max(100000),expiresAt:date.nullable()}).strict().parse(body);
      return this.db.$transaction(async tx=>{
        const before=await tx.tenant.findUnique({where:{id:id.parse(recordId)}});if(!before)throw new NotFoundException();
        const profile=before.profile&&typeof before.profile==='object'&&!Array.isArray(before.profile)?{...(before.profile as any)}:{};
        delete profile.billingSuspendedAt;delete profile.billingPreviousStatus;delete profile.billingManualActive;delete profile.billingManualActivatedAt;delete profile.suspensionReason;
        if(input.status==='ACTIVE'){profile.billingManualActive=true;profile.billingManualActivatedAt=new Date().toISOString();}
        else if(input.status==='SUSPENDED')profile.suspensionReason='MANUAL';
        const cleanProfile=Object.fromEntries(Object.entries(profile).filter(([,v])=>v!==undefined)) as Prisma.InputJsonObject;
        const after=await tx.tenant.update({where:{id:recordId},data:{...input,profile:cleanProfile}});
        if(['SUSPENDED','ARCHIVED'].includes(after.status))await tx.session.deleteMany({where:{tenantId:recordId}});
        await audit(tx,ctx,'SUBSCRIPTION_CHANGED','tenants',recordId,before,after);return after;
      });
    }
    if(type==='leads'||type==='plans'){
      const parsed=(type==='leads'?leadSchema.extend({companyId:id.nullable().optional(),expectedUpdatedAt:z.string().datetime().optional()}):planSchema).parse(body) as any;
      const {companyId:linkedCompanyId,expectedUpdatedAt,...input}=parsed;
      if(linkedCompanyId)requirePermission(ctx,'tenants','VIEW');
      return this.db.$transaction(async tx=>{if(type==='leads'&&recordId)await tx.$queryRaw`SELECT id FROM leads WHERE id=${id.parse(recordId)}::uuid FOR UPDATE`;const table=(tx as any)[model];const before=recordId?await table.findUnique({where:{id:id.parse(recordId)}}):null;if(recordId&&!before)throw new NotFoundException();if(type==='leads'&&before&&expectedUpdatedAt&&before.updatedAt.toISOString()!==expectedUpdatedAt)throw new ConflictException('This lead changed in another window. Refresh before saving.');if(type==='leads'&&linkedCompanyId){const company=await tx.tenant.findUnique({where:{id:linkedCompanyId}});if(!company)throw new BadRequestException('Linked company not found.');const existing=before?salesCompany(before,await tx.tenant.findMany({select:{id:true,code:true,status:true,expiresAt:true}})):null;if(existing&&existing.id!==company.id)throw new ConflictException('This lead is already linked to another company.');input.notes='[TCW_COMPANY:'+company.id+']\n'+String(input.notes??'').replace(/^\[(?:CUSTOM_PLAN|TCW_COMPANY):[a-f0-9-]{36}\]\n?/i,'');}if(type==='leads'&&before){const linked=salesCompany(before,await tx.tenant.findMany({select:{id:true,code:true,status:true,expiresAt:true}}));if(linked){if(activeSalesCompany(linked)&&(input as any).stage!==before.stage)throw new ConflictException('Active customers are grouped automatically. Change subscriptions from Companies.');(input as any).notes=(before.notes.match(/^\[(?:CUSTOM_PLAN|TCW_COMPANY):[a-f0-9-]{36}\]/i)?.[0]??'[TCW_COMPANY:'+linked.id+']')+'\n'+String((input as any).notes??'').replace(/^\[(?:CUSTOM_PLAN|TCW_COMPANY):[a-f0-9-]{36}\]\n?/i,'');}}const after=recordId?await table.update({where:{id:recordId},data:input}):await table.create({data:input});await audit(tx,ctx,'UPDATED',type,after.id,before,after);return after;});
    }
    if(type==='invoices'&&method==='POST'){
      const input=z.object({tenantId:id,number:z.string().min(1).max(100),amount:z.number().int().min(1).max(1e9),tax:z.number().int().min(0).max(1e9),dueDate:date}).strict().parse(body);
      if(!await this.db.tenant.findUnique({where:{id:input.tenantId}}))throw new BadRequestException('Company not found.');
      return this.db.$transaction(async tx=>{const after=await tx.invoice.create({data:{...input,total:input.amount+input.tax}});await audit(tx,ctx,'INVOICE_CREATED','invoices',after.id,undefined,after);return after;});
    }
    if(type==='invoices'&&recordId&&method==='DELETE'){
      return this.db.$transaction(async tx=>{
        const invoice=await tx.invoice.findUnique({where:{id:id.parse(recordId)}});
        if(!invoice)throw new NotFoundException('Invoice not found.');
        const paymentCount=await tx.payment.count({where:{invoiceId:invoice.id}});
        if(invoice.paidAmount>0||paymentCount>0)throw new BadRequestException('Invoices with recorded payments cannot be deleted.');
        await tx.invoice.delete({where:{id:invoice.id}});
        await audit(tx,ctx,'INVOICE_DELETED','invoices',invoice.id,invoice,undefined);
        return {ok:true};
      });
    }
    if(type==='payments'&&method==='POST'){
      const input=z.object({invoiceId:id,amount:z.number().int().min(1).max(1e9),reference:z.string().min(1).max(100),date}).strict().parse(body);
      const after=await this.db.$transaction(async tx=>{
        await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${input.invoiceId}::uuid FOR UPDATE`;
        const invoice=await tx.invoice.findUnique({where:{id:input.invoiceId}});if(!invoice)throw new NotFoundException();
        if(input.amount>invoice.total-invoice.paidAmount)throw new BadRequestException('Payment exceeds the outstanding balance.');
        const payment=await tx.payment.create({data:{...input,tenantId:invoice.tenantId}});
        const paidAmount=invoice.paidAmount+input.amount;
        const overdue=paidAmount<invoice.total&&invoice.dueDate<new Date(new Date().toISOString().slice(0,10)+'T00:00:00.000Z');
        await tx.invoice.update({where:{id:invoice.id},data:{paidAmount,status:paidAmount===invoice.total?'PAID':overdue?'OVERDUE':'PART_PAID'}});
        if(paidAmount===invoice.total){
          const company=await tx.tenant.findUnique({where:{id:invoice.tenantId}});
          if(company&&!(this.object(company.profile).pendingInvoiceId===invoice.id&&isPlanDowngrade(company.plan,String(this.object(company.profile).pendingPlan??company.plan)))){const nextExpiry=new Date(Math.max(Date.now(),company.expiresAt?.getTime()??0));nextExpiry.setUTCDate(nextExpiry.getUTCDate()+30);const profile=this.object(company.profile),pending=profile.pendingInvoiceId===invoice.id?await tx.plan.findUnique({where:{name:String(profile.pendingPlan??'')}}):null;delete profile.pendingPaymentProof;delete profile.suspensionReason;delete profile.pendingInvoiceId;delete profile.pendingPlan;profile.subscriptionCycle='MONTHLY';await tx.tenant.update({where:{id:company.id},data:{status:'ACTIVE',expiresAt:nextExpiry,...(pending?{plan:pending.name,employeeLimit:pending.employeeLimit}:{}),profile}});await recordSubscriptionInvoice(tx,company,{...invoice,paidAmount,status:'PAID'},{planName:pending?.name??company.plan,cycle:'MONTHLY',snapshot:{}},new Date(nextExpiry.getTime()-30*86400000),nextExpiry);}
        }
        await audit(tx,ctx,'PAYMENT_RECORDED','payments',payment.id,undefined,payment);return payment;
      });
      await syncCompanyAccess(this.db,after.tenantId);return after;
    }
    if(type==='support'&&recordId){const input=z.object({status:z.enum(['OPEN','IN_PROGRESS','RESOLVED']),response:z.string().max(5000),assignedTo:z.string().max(120).optional().nullable()}).strict().parse(body);return this.db.$transaction(async tx=>{const before=await tx.supportTicket.findUniqueOrThrow({where:{id:id.parse(recordId)}});const after=await tx.supportTicket.update({where:{id:recordId},data:{...input,closedAt:input.status==='RESOLVED'?new Date():null}});if(input.response.trim())await tx.supportTicketMessage.create({data:{tenantId:after.tenantId,ticketId:after.id,authorId:ctx.user.id,authorScope:'PLATFORM',authorName:input.assignedTo?.trim()||ctx.user.name,message:input.response.trim()}});const requester=await tx.supportTicketMessage.findFirst({where:{tenantId:after.tenantId,ticketId:after.id,authorScope:'TENANT',authorId:{not:null}},orderBy:{createdAt:'asc'},select:{authorId:true}});if(requester?.authorId){const notice=await tx.notification.create({data:{tenantId:after.tenantId,userId:requester.authorId,title:`Support ticket ${after.ticketNumber} updated`,message:`Status: ${after.status}. ${after.response?after.response.slice(0,300):'TCW Support updated your request.'}`}});sendPush(this.db,{tenantId:after.tenantId,userId:requester.authorId,title:notice.title,body:notice.message,url:'/support',tag:'tcw-'+notice.id}).catch(()=>{});}await audit(tx,ctx,'TICKET_UPDATED','support',recordId,before,after);return after;});}
    throw new BadRequestException('Unsupported operation.');
  }
}
