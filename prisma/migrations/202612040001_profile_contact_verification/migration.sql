ALTER TABLE "users" ADD COLUMN "verified_email" TEXT, ADD COLUMN "registered_mobile" TEXT;

CREATE TABLE "contact_verifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "binding_hash" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "ready_at" TIMESTAMP(3),
    "consumed_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "contact_verifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "contact_verifications_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "contact_verifications_user_id_channel_created_at_idx"
    ON "contact_verifications"("user_id", "channel", "created_at");

-- Backfill only the original owner when the signup audit matches the current email.
UPDATE "users" AS u
SET "verified_email" = lower(u."email"), "registered_mobile" = t."profile"->>'ownerPhone'
FROM "tenants" AS t, "audit_logs" AS a
WHERE u."tenant_id" = t."id"
  AND a."entityId" = t."id"::text
  AND a."action" = 'PUBLIC_TRIAL_SIGNUP'
  AND lower(u."email") = lower(a."after"->>'ownerEmail')
  AND t."profile"->>'signupContactsVerifiedAt' IS NOT NULL
  AND t."profile"->>'ownerPhone' ~ '^\+[1-9][0-9]{7,14}$';
