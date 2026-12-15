-- Staging only. Do not apply until signup gate and recurring collector roll out together.
CREATE TABLE trial_signup_registration (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL,
  request_key uuid NOT NULL,
  gateway_revision uuid NOT NULL,
  plan text NOT NULL CHECK (plan IN ('STARTER','GROWTH','ENTERPRISE')),
  cycle text NOT NULL CHECK (cycle IN ('MONTHLY','YEARLY')),
  amount_paise integer NOT NULL CHECK (amount_paise BETWEEN 500 AND 1500000),
  consent_at timestamptz NOT NULL DEFAULT now(),
  state text NOT NULL DEFAULT 'CREATING' CHECK (state IN ('CREATING','READY','VERIFIED')),
  registration jsonb,
  invoice_id text,
  payment_id text,
  token_ciphertext text,
  authorized_at bigint,
  first_debit_floor bigint,
  trial_receipt text UNIQUE,
  UNIQUE (gateway_revision,invoice_id),
  UNIQUE (gateway_revision,payment_id),
  CHECK ((state='CREATING' AND registration IS NULL AND invoice_id IS NULL) OR
         (state IN ('READY','VERIFIED') AND registration IS NOT NULL AND invoice_id IS NOT NULL)),
  CHECK ((state='VERIFIED' AND payment_id IS NOT NULL AND token_ciphertext IS NOT NULL
        AND authorized_at IS NOT NULL AND first_debit_floor=authorized_at+259200 AND trial_receipt IS NOT NULL) OR
        (state<>'VERIFIED' AND payment_id IS NULL AND token_ciphertext IS NULL AND authorized_at IS NULL
        AND first_debit_floor IS NULL AND trial_receipt IS NULL))
);
