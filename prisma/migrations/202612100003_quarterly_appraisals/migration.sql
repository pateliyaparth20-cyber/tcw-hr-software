CREATE TABLE "appraisal_cycles" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "quarter" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "opened_by" UUID NOT NULL,
    "closed_by" UUID,
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "appraisal_cycles_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "appraisal_cycles_quarter_check" CHECK ("quarter" BETWEEN 1 AND 4),
    CONSTRAINT "appraisal_cycles_year_check" CHECK ("year" BETWEEN 2000 AND 2100),
    CONSTRAINT "appraisal_cycles_status_check" CHECK (
        ("status" = 'OPEN' AND "closed_by" IS NULL AND "closed_at" IS NULL) OR
        ("status" = 'CLOSED' AND "closed_by" IS NOT NULL AND "closed_at" IS NOT NULL)
    )
);

CREATE TABLE "appraisals" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "cycle_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'AWAITING_SELF',
    "goals_snapshot" JSONB,
    "self_review" TEXT,
    "self_submitted_by" UUID,
    "self_submitted_at" TIMESTAMP(3),
    "manager_feedback" TEXT,
    "final_rating" INTEGER,
    "finalized_by" UUID,
    "finalized_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "cancelled_by" UUID,
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "appraisals_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "appraisals_status_check" CHECK ("status" IN ('AWAITING_SELF', 'AWAITING_MANAGER', 'FINALIZED', 'CANCELLED')),
    CONSTRAINT "appraisals_rating_check" CHECK ("final_rating" BETWEEN 1 AND 5)
);

CREATE UNIQUE INDEX "appraisal_cycles_tenant_id_id_key" ON "appraisal_cycles"("tenant_id", "id");
CREATE UNIQUE INDEX "appraisal_cycles_tenant_id_year_quarter_key" ON "appraisal_cycles"("tenant_id", "year", "quarter");
CREATE UNIQUE INDEX "appraisals_tenant_id_id_key" ON "appraisals"("tenant_id", "id");
CREATE UNIQUE INDEX "appraisals_tenant_id_cycle_id_employee_id_key" ON "appraisals"("tenant_id", "cycle_id", "employee_id");
CREATE INDEX "appraisals_tenant_id_employee_id_idx" ON "appraisals"("tenant_id", "employee_id");

ALTER TABLE "appraisal_cycles" ADD CONSTRAINT "appraisal_cycles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "appraisals" ADD CONSTRAINT "appraisals_tenant_id_cycle_id_fkey" FOREIGN KEY ("tenant_id", "cycle_id") REFERENCES "appraisal_cycles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "appraisals" ADD CONSTRAINT "appraisals_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employees"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
