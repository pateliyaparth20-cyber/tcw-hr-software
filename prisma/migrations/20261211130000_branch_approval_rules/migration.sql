CREATE TABLE "branch_approval_rules" (
 "id" UUID NOT NULL DEFAULT gen_random_uuid(), "tenant_id" UUID NOT NULL, "branch_id" UUID NOT NULL,
 "resource" TEXT NOT NULL CHECK ("resource" IN ('leave','punch-corrections')),
 "primary_user_id" UUID, "backup_user_id" UUID, "reminder_hours" INTEGER NOT NULL DEFAULT 24 CHECK ("reminder_hours" BETWEEN 1 AND 168),
 "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "branch_approval_rules_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "branch_approval_rules_tenant_id_branch_id_resource_key" ON "branch_approval_rules"("tenant_id","branch_id","resource");

CREATE TABLE "branch_approval_assignments" (
 "id" UUID NOT NULL DEFAULT gen_random_uuid(), "tenant_id" UUID NOT NULL, "request_id" UUID NOT NULL,
 "resource" TEXT NOT NULL CHECK ("resource" IN ('leave','punch-corrections')),
 "employee_id" UUID NOT NULL, "branch_id" UUID NOT NULL, "requested_by_id" UUID NOT NULL,
 "assignee_user_id" UUID, "source" TEXT NOT NULL CHECK ("source" IN ('PRIMARY','BACKUP','HR_QUEUE')),
 "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING','APPROVED','REJECTED','CANCELLED')),
 "due_at" TIMESTAMP(3) NOT NULL, "reminder_hours" INTEGER NOT NULL CHECK ("reminder_hours" BETWEEN 1 AND 168), "reminded_at" TIMESTAMP(3),
 CONSTRAINT "branch_approval_assignments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "branch_approval_assignments_tenant_id_resource_request_id_key" ON "branch_approval_assignments"("tenant_id","resource","request_id");
CREATE INDEX "branch_approval_assignments_assignee_idx" ON "branch_approval_assignments"("tenant_id","resource","assignee_user_id","status");
CREATE INDEX "branch_approval_assignments_due_idx" ON "branch_approval_assignments"("status","reminded_at","due_at");
