-- First recurring debit after a verified trial mandate. No data is backfilled.
CREATE TABLE trial_collection_cycles (
 tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
 trial_id uuid NOT NULL,
 merchant_revision uuid NOT NULL,
 amount_paise integer NOT NULL CHECK (amount_paise >= 100),
 currency text NOT NULL CHECK (currency = 'INR'),
 authorized_at bigint NOT NULL CHECK (authorized_at BETWEEN 1 AND 253402041599),
 planned_at bigint NOT NULL CHECK (planned_at <= 253402300799 AND planned_at >= authorized_at + 259200),
 consent_digest text NOT NULL CHECK (consent_digest ~ '^[a-f0-9]{64}$'),
 mandate_ref text NOT NULL CHECK (mandate_ref ~ '^token_[A-Za-z0-9]{6,60}$'),
 customer_ref text NOT NULL CHECK (customer_ref ~ '^cust_[A-Za-z0-9]{6,60}$'),
 notice_claimed_at timestamptz,
 order_ref text CHECK (order_ref ~ '^order_[A-Za-z0-9]{6,60}$'),
 notice_ref text CHECK (notice_ref ~ '^notification_[A-Za-z0-9]{6,60}$'),
 delivered_at bigint,
 debit_claimed_at timestamptz,
 payment_ref text CHECK (payment_ref ~ '^pay_[A-Za-z0-9]{6,60}$'),
 settled_at timestamptz,
 cancelled_at timestamptz,
 PRIMARY KEY (tenant_id,trial_id),
 UNIQUE (merchant_revision,mandate_ref),
 UNIQUE (merchant_revision,order_ref),
 UNIQUE (merchant_revision,payment_ref),
 CHECK ((order_ref IS NULL) = (notice_ref IS NULL)),
 CHECK (order_ref IS NULL OR notice_claimed_at IS NOT NULL),
 CHECK (delivered_at IS NULL OR (order_ref IS NOT NULL AND delivered_at >= authorized_at AND delivered_at <= planned_at - 86400)),
 CHECK (debit_claimed_at IS NULL OR delivered_at IS NOT NULL),
 CHECK (payment_ref IS NULL OR debit_claimed_at IS NOT NULL),
 CHECK (settled_at IS NULL OR payment_ref IS NOT NULL)
);
CREATE INDEX trial_collection_pending ON trial_collection_cycles (planned_at)
 WHERE cancelled_at IS NULL AND debit_claimed_at IS NULL;

-- Production runtime must not expose this table or these statements to the browser.
ALTER TABLE trial_collection_cycles ENABLE ROW LEVEL SECURITY;

