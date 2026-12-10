# Attendance corrections, candidate hiring, and quarterly appraisals

## Missing-punch corrections

- In **Attendance → Punch corrections**, a linked employee can request one missing IN or OUT punch for a completed, unlocked shift. Select the date and enter the time in the shift's timezone. The original punches are retained.
- An authorized reporting manager or attendance administrator can review the request. Rejection needs a reason. Approval adds an auditable correction punch and recalculates attendance using the employee's applicable shift and policy.
- In **Attendance → Monthly**, HR can review **Payroll readiness** before locking the month. The view shows unresolved requests and projected payable-unit changes when the correction is still valid. Resolve the pending requests before locking; the projection is not a salary or payout estimate.

## Candidate to employee draft

- In **Recruitment**, move the candidate to **Hired** once they accept, then select **Create employee draft**. Verify the prefilled name, phone, and email, and provide the employee ID and joining date.
- The new employee is inactive and has no login. The joining checklist starts automatically. Use **Open employee profile → Joining checklist** to review it, then activate the employee and grant app access separately when ready.
- The conversion respects the company employee limit, records the linked employee, and does not create a second record if retried.

## Quarterly appraisals

- On Enterprise, use **Performance → Appraisals** to open a year and quarter and assign reviews. The employee and their designated reporting manager need active accounts with the relevant Performance permissions.
- The employee submits a self-review against the quarter's goals. The reporting manager then records feedback and a final rating. HR can track the review status and close the cycle after outstanding reviews are resolved.
- No 360-degree or AI ratings are used. The general audit log records review transitions, not the review text or rating.

## Rollout

Apply the additive Prisma migrations through the normal release process before serving the new application version. Verify the three workflows using synthetic accounts in staging first. No production deployment or data migration is part of branch verification.
