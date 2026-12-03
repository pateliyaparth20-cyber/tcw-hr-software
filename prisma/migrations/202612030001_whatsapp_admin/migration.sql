CREATE TABLE "whatsapp_messages" (
  "id" UUID PRIMARY KEY,
  "account_id" TEXT NOT NULL,
  "phone_id" TEXT NOT NULL,
  "recipient_hash" TEXT NOT NULL,
  "recipient_last4" TEXT NOT NULL,
  "payload_hash" TEXT NOT NULL,
  "template" TEXT NOT NULL,
  "language" TEXT NOT NULL,
  "provider_id" TEXT UNIQUE,
  "status" TEXT NOT NULL,
  "error_code" INTEGER,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "whatsapp_messages_account_phone_created_idx"
  ON "whatsapp_messages" ("account_id", "phone_id", "created_at");
