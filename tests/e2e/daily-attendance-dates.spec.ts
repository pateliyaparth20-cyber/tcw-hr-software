import { expect, test } from '@playwright/test';

const dates = [
  ['2026-12-08', 'Asha Previous'],
  ['2026-12-09', 'Ravi Yesterday'],
  ['2026-12-10', 'Mira Today'],
];

for (const role of ['HR', 'EMPLOYEE']) {
  test(`${role} sees today by default, can choose one date or a range, and can reset`, async ({ page }) => {
    if (role === 'EMPLOYEE') await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.setFixedTime(new Date('2026-12-09T20:00:00Z'));
    await page.addInitScript(() => {
      localStorage.setItem('tcw_cookie_consent_v1', 'essential');
      sessionStorage.setItem('tcw_active_window_tenant', '1');
    });
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/auth/me') {
        return route.fulfill({ json: {
          user: { id: 'fixture-user', name: 'Fixture User', role, scope: 'TENANT', permissions: ['attendance:VIEW', 'attendance:EXPORT', 'reports:EXPORT'] },
          company: { id: 'fixture-company', name: 'Fixture Company', code: 'FIXTURE', status: 'ACTIVE', plan: 'ENTERPRISE', timezone: 'Asia/Kolkata' },
          csrf: 'fixture-csrf',
        } });
      }
      if (url.pathname === '/api/attendance') {
        const from = url.searchParams.get('from') ?? '';
        const to = url.searchParams.get('to') ?? '';
        const selected = dates.filter(([date]) => date >= from && date <= to);
        return route.fulfill({ json: { items: selected.map(([date, employeeName]) => ({
          id: date, date, employeeId: 'employee-1', employeeName,
          status: 'PRESENT', workingNow: date === '2026-12-10',
        })) } });
      }
      return route.fulfill({ json: { items: [] } });
    });
    await page.goto('/attendance?proxy=1');
    const from = page.getByLabel('From date');
    const to = page.getByLabel('To date');
    const today = page.getByRole('button', { name: 'Today', exact: true });
    const table = page.locator('.attendance-frozen-table');
    await expect(from).toHaveValue('2026-12-10');
    await expect(to).toHaveValue('2026-12-10');
    await expect(today).toHaveAttribute('aria-pressed', 'true');
    await expect(table).toContainText('Mira Today');
    await expect(table).not.toContainText('Ravi Yesterday');

    await from.fill('2026-12-08');
    await expect(to).toHaveValue('2026-12-08');
    await expect(table).toContainText('Asha Previous');
    await expect(table).not.toContainText('Mira Today');
    if (role === 'EMPLOYEE') await expect(page.getByRole('button', { name: 'Check OUT' })).toBeVisible();

    await to.fill('2026-12-09');
    await expect(table).toContainText('Ravi Yesterday');
    await expect(table).toContainText('Asha Previous');
    await expect(table).not.toContainText('Mira Today');
    await expect(today).toHaveAttribute('aria-pressed', 'false');
    if (role === 'HR') {
      await expect(page.getByRole('link', { name: 'Download CSV' })).toHaveAttribute('href', /from=2026-12-08&to=2026-12-09/);
    }

    await today.click();
    await expect(from).toHaveValue('2026-12-10');
    await expect(to).toHaveValue('2026-12-10');
    await expect(table).toContainText('Mira Today');
    await expect(table).not.toContainText('Asha Previous');
  });
}
