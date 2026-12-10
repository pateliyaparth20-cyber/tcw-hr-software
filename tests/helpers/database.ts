import {PGlite} from '@electric-sql/pglite';
import {PrismaPGlite} from 'pglite-prisma-adapter';
import {PrismaClient} from '@prisma/client';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
export async function embeddedDatabase(directory?:string){
 const pg=new PGlite(directory);
 await pg.waitReady;
 const exists=await pg.query("SELECT to_regclass('public.tenants') AS name");
 if(!(exists.rows[0] as any)?.name){
  for(const entry of (await readdir(path.resolve('prisma/migrations'),{withFileTypes:true})).filter(e=>e.isDirectory()).sort((a,b)=>a.name.localeCompare(b.name)))await pg.exec(await readFile(path.resolve('prisma/migrations',entry.name,'migration.sql'),'utf8'));
 }else{
  // Embedded demo databases predate Prisma's migration table. Apply additive launch upgrades by schema detection so copied .local-data keeps working.
  const loginId=await pg.query("SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='login_id'");
  if(!loginId.rows.length)await pg.exec(await readFile(path.resolve('prisma/migrations/202609260002_launch_onboarding/migration.sql'),'utf8'));
  const deviceMaps=await pg.query("SELECT to_regclass('public.device_employee_maps') AS name");
  if(!(deviceMaps.rows[0] as any)?.name)await pg.exec(await readFile(path.resolve('prisma/migrations/202609260003_biomax_foundation/migration.sql'),'utf8'));
  const attendanceLocks=await pg.query("SELECT to_regclass('public.attendance_period_locks') AS name");
  if(!(attendanceLocks.rows[0] as any)?.name)await pg.exec(await readFile(path.resolve('prisma/migrations/202609260004_attendance_payroll_automation/migration.sql'),'utf8'));
  const aiConfig=await pg.query("SELECT to_regclass('public.platform_ai_config') AS name");
  if(!(aiConfig.rows[0] as any)?.name)await pg.exec(await readFile(path.resolve('prisma/migrations/202609270005_ai_configuration/migration.sql'),'utf8'));
  const ticketNumber=await pg.query("SELECT 1 FROM information_schema.columns WHERE table_name='support_tickets' AND column_name='ticket_number'");
  if(!ticketNumber.rows.length)await pg.exec(await readFile(path.resolve('prisma/migrations/202609270006_v11_production_launch/migration.sql'),'utf8'));
  const supportMessages=await pg.query("SELECT to_regclass('public.support_ticket_messages') AS name");
  if(!(supportMessages.rows[0] as any)?.name)await pg.exec(await readFile(path.resolve('prisma/migrations/202609270007_v11_support_threads/migration.sql'),'utf8'));
 }
 const operations=await pg.query("SELECT to_regclass('public.salary_versions') AS name");
 if(!(operations.rows[0] as any)?.name)await pg.exec(await readFile(path.resolve('prisma/migrations/202610060008_hr_operations/migration.sql'),'utf8'));
 const security=await pg.query("SELECT to_regclass('public.user_security') AS name");
 if(!(security.rows[0] as any)?.name)await pg.exec(await readFile(path.resolve('prisma/migrations/202610060009_two_factor/migration.sql'),'utf8'));
 const payments=await pg.query("SELECT to_regclass('public.company_payout_connections') AS name");
 if(!(payments.rows[0] as any)?.name)await pg.exec(await readFile(path.resolve('prisma/migrations/202610070010_company_payroll_payments/migration.sql'),'utf8'));
 const field=await pg.query("SELECT to_regclass('public.field_work_sessions') AS name");
 if(!(field.rows[0] as any)?.name)await pg.exec(await readFile(path.resolve('prisma/migrations/202610070011_field_work/migration.sql'),'utf8'));
 const faceStatus=await pg.query("SELECT 1 FROM information_schema.columns WHERE table_name='employee_face_profiles' AND column_name='status'");
 if(!faceStatus.rows.length)await pg.exec(await readFile(path.resolve('prisma/migrations/202610070012_server_face_verification/migration.sql'),'utf8'));
 const proxyColumns=await pg.query("SELECT 1 FROM information_schema.columns WHERE table_name='sessions' AND column_name='proxy_parent_session_id'");
 if(!proxyColumns.rows.length)await pg.exec(await readFile(path.resolve("prisma/migrations/202610070013_company_proxy_teams/migration.sql"),"utf8"));
 const biometric=await pg.query("SELECT to_regclass('public.employee_biometric_devices') AS name");
 if(!(biometric.rows[0] as any)?.name)await pg.exec(await readFile(path.resolve('prisma/migrations/202610080014_phone_biometric/migration.sql'),'utf8'));
 const workforce=await pg.query("SELECT to_regclass('public.workforce_configs') AS name");
 if(!(workforce.rows[0] as any)?.name)await pg.exec(await readFile(path.resolve('prisma/migrations/202611210015_workforce_policies/migration.sql'),'utf8'));
 const billing=await pg.query("SELECT to_regclass('public.billing_checkouts') AS name");
 if(!(billing.rows[0] as any)?.name)await pg.exec(await readFile(path.resolve('prisma/migrations/202611220016_subscription_gateway/migration.sql'),'utf8'));
 const whatsapp=await pg.query("SELECT to_regclass('public.whatsapp_messages') AS name");
 if(!(whatsapp.rows[0] as any)?.name)await pg.exec(await readFile(path.resolve('prisma/migrations/202612030001_whatsapp_admin/migration.sql'),'utf8'));
 const whatsappNotices=await pg.query("SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='whatsapp_notification_phone'");
 if(!whatsappNotices.rows.length)await pg.exec(await readFile(path.resolve('prisma/migrations/202612030002_whatsapp_email_notices/migration.sql'),'utf8'));
 const signupVerifications=await pg.query("SELECT to_regclass('public.signup_verifications') AS name");
 if(!(signupVerifications.rows[0] as any)?.name)await pg.exec(await readFile(path.resolve('prisma/migrations/202612030003_signup_verification/migration.sql'),'utf8'));
 const contactVerifications=await pg.query("SELECT to_regclass('public.contact_verifications') AS name");
 if(!(contactVerifications.rows[0] as any)?.name)await pg.exec(await readFile(path.resolve('prisma/migrations/202612040001_profile_contact_verification/migration.sql'),'utf8'));
 const whatsappHistory=await pg.query("SELECT 1 FROM information_schema.columns WHERE table_name='whatsapp_messages' AND column_name='kind'");
 if(!whatsappHistory.rows.length)await pg.exec(await readFile(path.resolve('prisma/migrations/202612040002_whatsapp_message_history/migration.sql'),'utf8'));
 const candidateConversion=await pg.query("SELECT 1 FROM information_schema.columns WHERE table_name='candidates' AND column_name='converted_employee_id'");
 if(!candidateConversion.rows.length)await pg.exec(await readFile(path.resolve('prisma/migrations/202612100002_candidate_employee_draft/migration.sql'),'utf8'));
 const corrections=await pg.query("SELECT to_regclass('public.attendance_correction_requests') AS name");
 if(!(corrections.rows[0] as any)?.name)await pg.exec(await readFile(path.resolve('prisma/migrations/20261210090000_attendance_correction_requests/migration.sql'),'utf8'));
 const appraisal=await pg.query("SELECT to_regclass('public.appraisal_cycles') AS name");
 if(!(appraisal.rows[0] as any)?.name)await pg.exec(await readFile(path.resolve('prisma/migrations/202612100003_quarterly_appraisals/migration.sql'),'utf8'));
 const db=new PrismaClient({adapter:new PrismaPGlite(pg)});
 return {db,pg,close:async()=>{await db.$disconnect();await pg.close()}};
}
