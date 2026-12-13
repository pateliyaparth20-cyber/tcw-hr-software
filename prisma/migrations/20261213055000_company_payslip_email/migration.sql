ALTER TABLE "tenants"
  ADD COLUMN "payslip_email_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "payslip_email_revision" UUID;
ALTER TABLE "tenants"
  ADD CONSTRAINT "tenants_payslip_email_requires_revision" CHECK (NOT "payslip_email_enabled" OR "payslip_email_revision" IS NOT NULL);
