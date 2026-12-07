ALTER TABLE "employee_documents" ADD COLUMN "acknowledged_at" TIMESTAMP(3);

CREATE TABLE "report_preferences" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "report" TEXT NOT NULL,
  "filters" JSONB NOT NULL,
  "cadence" TEXT,
  "next_at" TIMESTAMP(3),
  "last_from" DATE,
  "last_to" DATE,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "report_preferences_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "report_preferences_tenant_id_user_id_idx" ON "report_preferences"("tenant_id", "user_id");
CREATE INDEX "report_preferences_next_at_idx" ON "report_preferences"("next_at");

CREATE TABLE "otp_email_metrics" (
  "day" DATE NOT NULL,
  "accepted" INTEGER NOT NULL DEFAULT 0,
  "failed" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "otp_email_metrics_pkey" PRIMARY KEY ("day")
);
