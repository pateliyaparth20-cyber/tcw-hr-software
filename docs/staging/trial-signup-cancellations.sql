-- Staging only, apply after trial-signup-registration.sql. A row is a permanent collection fence.
ALTER TABLE trial_signup_registration ADD CONSTRAINT trial_signup_cancellation_binding
  UNIQUE (id,tenant_id,gateway_revision);
CREATE TABLE trial_signup_cancellations (
  registration_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  gateway_revision uuid NOT NULL,
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempted_at timestamptz,
  confirmed_at timestamptz,
  FOREIGN KEY (registration_id,tenant_id,gateway_revision)
    REFERENCES trial_signup_registration(id,tenant_id,gateway_revision) ON DELETE CASCADE
);
CREATE INDEX trial_signup_cancellations_tenant ON trial_signup_cancellations(tenant_id);
