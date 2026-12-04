ALTER TABLE "users" ADD COLUMN "date_of_birth" DATE;
CREATE INDEX "users_verified_email_idx" ON "users"("verified_email");
CREATE INDEX "users_registered_mobile_idx" ON "users"("registered_mobile");
