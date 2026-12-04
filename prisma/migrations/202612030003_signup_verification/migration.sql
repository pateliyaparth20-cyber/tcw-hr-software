CREATE TABLE "signup_verifications" (
    "id" UUID NOT NULL,
    "email_hash" TEXT NOT NULL,
    "phone_hash" TEXT NOT NULL,
    "source_hash" TEXT NOT NULL,
    "email_code_hash" TEXT NOT NULL,
    "phone_code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "ready_at" TIMESTAMP(3),
    "consumed_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "signup_verifications_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "signup_verifications_email_hash_created_at_idx" ON "signup_verifications"("email_hash","created_at");
CREATE INDEX "signup_verifications_phone_hash_created_at_idx" ON "signup_verifications"("phone_hash","created_at");
CREATE INDEX "signup_verifications_source_hash_created_at_idx" ON "signup_verifications"("source_hash","created_at");
CREATE INDEX "signup_verifications_created_at_idx" ON "signup_verifications"("created_at");
