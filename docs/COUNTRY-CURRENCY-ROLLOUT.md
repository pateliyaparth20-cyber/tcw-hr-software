# Country, currency and payments

This change is a first phase. It does not turn on foreign-currency checkout, cross-border payroll, foreign withholding, or currency exchange.

| Area | Authoritative source | Behavior in this phase |
| --- | --- | --- |
| Subscription checkout | Saved billing country and the server's INR quote | Display the actual charge currency. Outside India, show the card choice only; the provider may still decline it. |
| Payroll, payslips and challans | Company currency configured before creating monetary records | Existing values keep their denomination; downloading from another country does not change it. The current payroll ledger uses two decimal places. |
| Salary payments | Provider capability and finalized payroll currency | Existing automated payouts use INR. Non-INR payroll cannot be recorded as PhonePe/GPay UPI. A completed external bank payment can be recorded where supported; this record does not send money. |

The settings API does not permit re-denominating salary or billing records by changing the company currency. Never rewrite historical currency or infer legal country from the browser, IP address, or payment card. An existing country option is not an assurance of availability or compliance.

## Before enabling a market

1. Select the launch country and currency and approve the local subscription prices, billing periods and tax treatment. Verify merchant activation, available payment methods and settlement currency in the provider account. Collect no credentials in chat.
2. Store the billed currency and price in the quote, checkout, provider verification and invoice records. Verify renewals, refunds and upgrade credits in the same currency. Do not mix currencies or silently convert the plan price.
3. For payroll, confirm the company's employing country, supported minor units, statutory requirements, and an approved payroll payout provider. Save country and currency once per payroll run before introducing multi-country payroll or organization currency migrations.
4. Test provincial or country requirements separately as applicable. Use synthetic records and payment-provider sandbox only until an authorized launch. Preserve existing INR subscriptions, payouts and receipts.

Provider references: [Razorpay International Payments](https://razorpay.com/accept-international-payments/) and [RazorpayX payout API](https://razorpay.com/docs/api/x/payout-wallet/create/payout-composite/?preferred-country=IN).
