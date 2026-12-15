import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import type {Database} from '../../../packages/database';
import {id} from '../../../packages/validation';
import {audit,type Context} from './context';

const confirmation=z.object({confirmation:z.string().trim().min(1).max(120)}).strict();

export async function purgeCompany(db:Database,ctx:Context,recordId:string,body:unknown){
  const companyId=id.parse(recordId);
  const input=confirmation.parse(body);
  try{
    return await db.$transaction(async tx=>{
      // Bound database locks and the purge statement independently of the proxy's response timeout.
      await tx.$queryRaw`SELECT set_config('lock_timeout', '3s', true),
        set_config('statement_timeout', '20000ms', true)`;
      const [company]=await tx.$queryRaw<{code:string}[]>`SELECT code FROM tenants
        WHERE id=${companyId}::uuid FOR UPDATE`;
      if(!company)throw new NotFoundException('Company not found.');
      if(input.confirmation.toUpperCase()!==company.code.toUpperCase())
        throw new BadRequestException('Enter the exact Company Code shown to permanently delete this company.');

      // Checkout creation and reconciliation take the same tenant lock. Never cancel a
      // provider mandate from deletion or discard an active or uncertain one locally.
      if(await tx.billingCheckout.count({where:{tenantId:companyId,kind:'AUTOPAY',OR:[
        {state:{notIn:['FAILED','ABANDONED','QUOTED']},OR:[
          {mandateStatus:null},{mandateStatus:{notIn:['cancelled','completed','expired']}},
        ]},
        {providerRef:{not:null},OR:[
          {mandateStatus:null},{mandateStatus:{notIn:['cancelled','completed','expired']}},
        ]},
      ]}}))throw new BadRequestException('Cancel and reconcile all AutoPay mandates before permanently deleting this company.');

      const schedules=await tx.$queryRaw<{status:string}[]>`SELECT status FROM payroll_payment_schedules
        WHERE tenant_id=${companyId}::uuid FOR UPDATE`;
      if(schedules.some(schedule=>schedule.status==='RUNNING'))
        throw new ConflictException('Wait for the running payroll payment to finish before deleting this company.');

      await tx.$queryRaw`SELECT set_config('app.raw_punch_delete_tenant', ${companyId}, true),
        set_config('app.allow_raw_punch_delete', 'on', true),
        set_config('app.audit_delete_tenant', ${companyId}, true),
        set_config('app.allow_audit_delete', 'on', true)`;
      // One static server-side batch preserves FK ordering and scope without paying for
      // a database round trip per table. The UUID comes only from the locked request above.
      await tx.$executeRaw`
      DO $company_purge$
      DECLARE
        target_id uuid := current_setting('app.raw_punch_delete_tenant')::uuid;
        target_code text;
      BEGIN
      SELECT code INTO STRICT target_code FROM tenants WHERE id = target_id;
      DELETE FROM "user_security" s USING "users" u
       WHERE u."tenant_id" = target_id AND s."user_id" = u."id";
      DELETE FROM "branch_approval_assignments" WHERE "tenant_id" = target_id;
      DELETE FROM "branch_approval_rules" WHERE "tenant_id" = target_id;
      DELETE FROM "attendance_correction_requests" WHERE "tenant_id" = target_id;
      DELETE FROM "salary_versions" WHERE "tenant_id" = target_id;
      DELETE FROM "payroll_loans" WHERE "tenant_id" = target_id;
      DELETE FROM "loan_installments" WHERE "tenant_id" = target_id;
      DELETE FROM "approval_policies" WHERE "tenant_id" = target_id;
      DELETE FROM "approval_requests" WHERE "tenant_id" = target_id;
      DELETE FROM "course_enrollments" WHERE "tenant_id" = target_id;
      DELETE FROM "asset_events" WHERE "tenant_id" = target_id;
      DELETE FROM "employee_tasks" WHERE "tenant_id" = target_id;
      DELETE FROM "support_ticket_messages" WHERE "tenant_id" = target_id;
      DELETE FROM "payroll_payouts" WHERE "tenant_id" = target_id;
      DELETE FROM "payroll_payment_schedules" WHERE "tenant_id" = target_id;
      DELETE FROM "company_payout_connection_versions" WHERE "tenant_id" = target_id;
      DELETE FROM "company_payout_connections" WHERE "tenant_id" = target_id;
      DELETE FROM "payroll_items" WHERE "tenant_id" = target_id;
      DELETE FROM "payroll_adjustments" WHERE "tenant_id" = target_id;
      DELETE FROM "workforce_configs" WHERE "tenant_id" = target_id;
      DELETE FROM "salary_contracts" WHERE "tenant_id" = target_id;
      DELETE FROM "payroll_pay_items" WHERE "tenant_id" = target_id;
      DELETE FROM "employee_tax_declarations" WHERE "tenant_id" = target_id;
      DELETE FROM "leave_policy_debits" WHERE "tenant_id" = target_id;
      DELETE FROM "billing_charges" WHERE "tenant_id" = target_id;
      DELETE FROM "billing_checkouts" WHERE "tenant_id" = target_id;
      DELETE FROM "payroll_runs" WHERE "tenant_id" = target_id;
      DELETE FROM "device_employee_maps" WHERE "tenant_id" = target_id;
      DELETE FROM "device_sync_logs" WHERE "tenant_id" = target_id;
      DELETE FROM "attendance_punches" WHERE "tenant_id" = target_id;
      DELETE FROM "attendance_daily" WHERE "tenant_id" = target_id;
      DELETE FROM "attendance_period_locks" WHERE "tenant_id" = target_id;
      DELETE FROM "biometric_challenges" WHERE "tenant_id" = target_id;
      DELETE FROM "employee_biometric_devices" WHERE "tenant_id" = target_id;
      DELETE FROM "employee_face_profiles" WHERE "tenant_id" = target_id;
      DELETE FROM "leave_requests" WHERE "tenant_id" = target_id;
      DELETE FROM "employee_exits" WHERE "tenant_id" = target_id;
      DELETE FROM "expense_claims" WHERE "tenant_id" = target_id;
      DELETE FROM "travel_requests" WHERE "tenant_id" = target_id;
      DELETE FROM "activity_events" WHERE "tenant_id" = target_id;
      DELETE FROM "goals" WHERE "tenant_id" = target_id;
      DELETE FROM "assets" WHERE "tenant_id" = target_id;
      DELETE FROM "candidates" WHERE "tenant_id" = target_id;
      DELETE FROM "employee_documents" WHERE "tenant_id" = target_id;
      DELETE FROM "payments" WHERE "tenant_id" = target_id;
      DELETE FROM "platform_settings" s USING "invoices" i
       WHERE i."tenant_id" = target_id AND s."key" = 'subscription-invoice:' || i."id"::text;
      DELETE FROM "invoices" WHERE "tenant_id" = target_id;
      DELETE FROM "support_tickets" WHERE "tenant_id" = target_id;
      DELETE FROM "meghna_conversations" WHERE "tenant_id" = target_id;
      DELETE FROM "notifications" WHERE "tenant_id" = target_id;
      DELETE FROM "outbox" WHERE "tenant_id" = target_id;
      DELETE FROM "password_resets" WHERE "tenant_id" = target_id;
      DELETE FROM "push_subscriptions" WHERE "tenant_id" = target_id;
      DELETE FROM "sessions" WHERE "tenant_id" = target_id;
      DELETE FROM "audit_logs" WHERE "tenant_id" = target_id;
      DELETE FROM "users" WHERE "tenant_id" = target_id;
      DELETE FROM "appraisals" WHERE "tenant_id" = target_id;
      DELETE FROM "appraisal_cycles" WHERE "tenant_id" = target_id;
      DELETE FROM "employees" WHERE "tenant_id" = target_id;
      DELETE FROM "attendance_devices" WHERE "tenant_id" = target_id;
      DELETE FROM "leave_types" WHERE "tenant_id" = target_id;
      DELETE FROM "calendar_events" WHERE "tenant_id" = target_id;
      DELETE FROM "salary_rules" WHERE "tenant_id" = target_id;
      DELETE FROM "productivity_rules" WHERE "tenant_id" = target_id;
      DELETE FROM "courses" WHERE "tenant_id" = target_id;
      DELETE FROM "jobs" WHERE "tenant_id" = target_id;
      DELETE FROM "teams" WHERE "tenant_id" = target_id;
      DELETE FROM "designations" WHERE "tenant_id" = target_id;
      DELETE FROM "departments" WHERE "tenant_id" = target_id;
      DELETE FROM "cost_centers" WHERE "tenant_id" = target_id;
      DELETE FROM "locations" WHERE "tenant_id" = target_id;
      DELETE FROM "branches" WHERE "tenant_id" = target_id;
      DELETE FROM "shifts" WHERE "tenant_id" = target_id;
      -- Clear explicitly linked leads and the first line of generated trial leads
      -- only, rather than matching a company code mention in arbitrary notes.
      DELETE FROM "leads"
       WHERE starts_with("notes", '[TCW_COMPANY:' || target_id::text || ']')
          OR starts_with("notes", '[CUSTOM_PLAN:' || target_id::text || ']')
          OR (split_part("notes", chr(10), 1) ~ '^(Admin-created [0-9]+-day trial|Self-service [0-9]+-day trial signup) · '
              AND right(split_part("notes", chr(10), 1), char_length(target_code) + 3) = ' · ' || target_code);
      END $company_purge$;`;
      // Other related data (e.g. Field Work, report preferences and statutory history)
      // is covered by tenant/employee foreign-key cascades.
      await tx.tenant.delete({where:{id:companyId}});
      await audit(tx,ctx,'COMPANY_PERMANENTLY_DELETED','tenants',companyId,undefined,{permanent:true});
      return {ok:true,deleted:true,id:companyId};
    },{maxWait:2500,timeout:24000});
  }catch(error){
    const err=error as {code?:string;meta?:{code?:string};message?:string};
    if(['P2024','P2028','P2034'].includes(err.code??'')||['55P03','57014','40P01'].includes(err.meta?.code??''))
      throw new ConflictException('Company deletion could not finish. Refresh Companies to check its status before retrying.');
    throw error;
  }
}
