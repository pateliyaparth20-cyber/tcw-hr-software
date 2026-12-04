ALTER TABLE "users" ADD COLUMN "onboarding_mobile" TEXT;
CREATE INDEX "users_onboarding_mobile_idx" ON "users"("onboarding_mobile");
