# Verified Signup Notifications For Super Admin

A successfully created self-service workspace with both email and WhatsApp verified can queue one private email to the designated platform Super Admin. It includes only owner name, company name, verified email and verified phone. No passwords, OTPs, session links, or billing details are included. Legacy unverified signups, failed verifications and OTP replays do not create a notification. The standard account-ready and verification flows are unchanged.

This feature is off by default. After the account owner approves the private recipient inbox, provision both of the following in the API environment (and the worker environment if using the worker instead of the API outbox):

- `SIGNUP_NOTICE_SUPER_ADMIN_ID`: The exact UUID of the designated active platform-level `SUPER_ADMIN` user. Do not use the tenant or login ID.
- `SIGNUP_NOTICE_SUPER_ADMIN_EMAIL`: The authorized private inbox, matching that account's current email. Do not use a forwarding or distribution address.

The standard Resend credential and verified sender must already be installed, with either the API's `EMAIL_OUTBOX_ENABLED=true` or its independent queue worker configured. Do not enable both processors for this purpose. The eligible recipient and original verified owner contacts are rechecked before delivery; a removed, demoted, reassigned, or changed recipient will never receive an old notification. New configuration does not backfill notices. Mail provider acceptance is not proof of inbox placement.
