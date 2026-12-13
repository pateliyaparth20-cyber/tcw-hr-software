# Payslip Email Delivery Verification

Use a single operator-controlled test inbox with prior approval of the address and previewed message. This probe uses the same Resend sender and request transport as payslip notifications. It does **not** read payroll, create a payslip or outbox record, reach an employee address list, change flags, start a worker, or submit payments.

Run from the trusted checkout with Node 22+ and dependencies installed. Set `PAYSLIP_PROBE_APPROVED_TO` to the one explicitly approved test inbox in your private shell. Provide the app's Resend credential via your authorized secret manager or environment; never put it in shell history, Git, or chat. The configured sender is `noreply@techcyberwarrior.in`; the domain must be verified in Resend.

1. Preview text and sole destination without any request: `node --import tsx scripts/payslip-email-probe.ts preview`.
2. Only after approval, choose and retain one current UTC ISO timestamp, then run `node --import tsx scripts/payslip-email-probe.ts send <UTC-ISO-timestamp> --confirm-approved-inbox`. Resend acceptance returns a receipt UUID. If acceptance is ambiguous, repeat **the same timestamp** and same inbox within 23 hours so Resend can deduplicate it. Do not create a new timestamp for a retry.
3. Query that receipt: `node --import tsx scripts/payslip-email-probe.ts status <receipt-UUID>`. This requires permission to read email receipts. If the app credential is sending-only, check that exact receipt in Resend Dashboard instead. Do not widen the app credential to run this test.
4. `recipient-server-accepted` means Resend's latest event is `delivered`. That is not proof of inbox placement. Ask the recipient to confirm seeing the subject and that the portal link reaches sign-in. Check Spam or Promotions if missing. A bounce or delay is not success.

This isolates provider routing without turning on production payslip emails. It does not verify the live payroll outbox, production flags, or employee delivery. Normal notifications still require an explicit finalization opt-in and eligible verified recipients. Never turn on delivery flags solely to run this probe.

References: [Resend email status](https://resend.com/docs/api-reference/emails/retrieve-email), [Resend idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys).

## Company Rollout

In the HR Portal, open **Payroll → Company & Payslip → Payslip Email**. Direct company administrators with Company Edit and Payroll Approve can turn it on or off. It starts off for every company. Switching it on sends no email; a direct approver must separately opt in when finalizing a new payroll. Existing finalized runs are not queued or reopened. Turning it off invalidates outstanding jobs from that setting revision; turning it on again does not resume those jobs. Email contains a secure sign-in link, not the slip or salary amounts.

The API polls only this company-scoped queue with its configured Resend key, independently of the ordinary email outbox. Keep ordinary outbox flags unchanged for a company rollout. Operators may set `PAYSLIP_EMAILS_ENABLED=false` to pause this queue globally when needed; do not use it as a company switch. No service-wide flag enables any company by itself. Confirm the company setting and readiness counts before the first opt-in.
