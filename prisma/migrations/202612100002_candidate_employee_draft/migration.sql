ALTER TABLE "candidates" ADD COLUMN "converted_employee_id" UUID;

CREATE UNIQUE INDEX "candidates_tenant_id_converted_employee_id_key"
ON "candidates"("tenant_id", "converted_employee_id");

ALTER TABLE "candidates" ADD CONSTRAINT "candidates_converted_employee_fkey"
FOREIGN KEY ("tenant_id", "converted_employee_id")
REFERENCES "employees"("tenant_id", "id")
ON DELETE RESTRICT ON UPDATE RESTRICT;
