CREATE TABLE "attendance_correction_requests" (
 "id" UUID PRIMARY KEY,
 "tenant_id" UUID NOT NULL,
 "employee_id" UUID NOT NULL,
 "attendance_id" UUID NOT NULL,
 "date" DATE NOT NULL,
 "punch_type" TEXT NOT NULL CHECK ("punch_type" IN ('IN', 'OUT')),
 "punch_time" TIMESTAMP(3) NOT NULL,
 "timezone" TEXT NOT NULL,
 "reason" TEXT NOT NULL,
 "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED')),
 "reviewed_by" UUID,
 "reviewed_at" TIMESTAMP(3),
 "review_note" TEXT,
 "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "attendance_correction_requests_tenant_id_date_status_idx" ON "attendance_correction_requests" ("tenant_id", "date", "status");
CREATE INDEX "attendance_correction_requests_tenant_id_employee_id_date_idx" ON "attendance_correction_requests" ("tenant_id", "employee_id", "date");
CREATE UNIQUE INDEX "attendance_correction_one_pending" ON "attendance_correction_requests" ("tenant_id", "employee_id", "date") WHERE "status" = 'PENDING';
