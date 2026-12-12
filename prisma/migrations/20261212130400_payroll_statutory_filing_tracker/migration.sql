CREATE TABLE "payroll_statutory_filing_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "run_id" UUID NOT NULL,
  "month" TEXT NOT NULL,
  "finalized_at" TIMESTAMP(3) NOT NULL,
  "authority" TEXT NOT NULL CHECK ("authority" IN ('pf','esi','pt','tds')),
  "scope_key" TEXT NOT NULL,
  "scope_label" TEXT NOT NULL,
  "filing_reference" TEXT,
  "payment_reference" TEXT,
  "revision" INTEGER NOT NULL CHECK ("revision" > 0),
  "recorded_by" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payroll_statutory_filing_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payroll_statutory_filing_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- Keep the append-only history even if the associated payroll is reopened and replaced.
CREATE UNIQUE INDEX "payroll_statutory_filing_events_revision_key" ON "payroll_statutory_filing_events" ("tenant_id","month","authority","scope_key","revision");
CREATE INDEX "payroll_statutory_filing_events_history_idx" ON "payroll_statutory_filing_events" ("tenant_id","month","created_at");
