import { test, expect } from '@playwright/test';

test('Punch corrections shows an empty month and usable requests at the current viewport', async ({ page }) => {
  if (process.env.TEST_PUNCH_MOBILE) await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date('2026-12-10T05:00:00Z'));
  await page.addInitScript(() => {
    localStorage.setItem('tcw_cookie_consent_v1', 'essential');
    sessionStorage.setItem('tcw_active_window_tenant', '1');
  });
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') {
      return route.fulfill({ json: {
        user: { id: 'test-user', name: 'Fixture User', role: process.env.TEST_PUNCH_MOBILE ? 'EMPLOYEE' : 'HR', scope: 'TENANT', permissions: ['attendance:VIEW'] },
        company: { id: 'test-company', name: 'Fixture Company', code: 'TEST', timezone: 'Asia/Kolkata', status: 'ACTIVE', plan: 'ENTERPRISE' },
        csrf: 'test-csrf',
      } });
    }
    if (url.pathname === '/api/attendance/corrections' && url.searchParams.get('month') === '2026-11') {
      return route.fulfill({ json: {
        pendingCount: 1, total: 1,
        eligible: [{ id: 'eligible-1', date: '2026-11-26', timezone: 'Asia/Kolkata' }],
        items: [{ id: 'pending-1', date: '2026-11-24', employeeName: 'Riya Fixture', punchType: 'OUT', punchTime: '2026-11-24T12:00:00Z', timezone: 'Asia/Kolkata', reason: 'Missed checkout after shift.', status: 'PENDING', currentPayableUnits: 50, proposedPayableUnits: 100, canApprove: true, canReject: true }],
      } });
    }
    return route.fulfill({ json: { items: [], total: 0, pendingCount: 0 } });
  });
  await page.goto('/attendance?tab=corrections&proxy=1');
  const panel = page.getByRole('region', { name: 'Punch corrections' });
  const month = panel.getByLabel('Correction month');
  await expect(panel.getByRole('heading', { name: 'Missing punch corrections' })).toBeVisible();
  await expect(month).toHaveValue('2026-12');
  await expect(panel.getByRole('heading', { name: 'No correction requests' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Request correction' })).toHaveCount(0);
  if (process.env.TEST_PUNCH_SCREENSHOT) await page.screenshot({path: process.env.TEST_PUNCH_SCREENSHOT});

  await month.fill('2026-11');
  await expect(panel.getByText('November 2026')).toBeVisible();
  const table = panel.getByRole('table', { name: 'Correction requests' });
  await expect(table.getByText('Riya Fixture')).toBeVisible();
  await expect(table.getByText('0.5 → 1')).toBeVisible();
  if (process.env.TEST_PUNCH_MOBILE) {
    expect(await table.evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(390);
  }
  await table.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Approve punch correction' })).toBeVisible();
  await page.keyboard.press('Escape');

  await panel.getByRole('button', { name: 'Request correction' }).click();
  const dialog = page.getByRole('dialog', { name: 'Request missing punch correction' });
  await expect(dialog.getByLabel('Attendance day')).toHaveValue('eligible-1');
  await expect(dialog.getByLabel('Actual date and time (Asia/Kolkata)')).toBeVisible();
});
