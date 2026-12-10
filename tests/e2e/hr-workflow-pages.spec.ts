import { expect, test, type Page } from '@playwright/test';

async function signIn(page: Page, platform = false) {
  await page.addInitScript(() => localStorage.setItem('tcw_cookie_consent_v1', 'essential'));
  await page.goto(platform ? 'http://localhost:3001/admin-login' : '/login');
  if (!platform) await page.locator('input[name=companyCode]').fill(process.env.DEMO_COMPANY_CODE!);
  await page.locator('input[name=username]').fill((platform ? process.env.ADMIN_EMAIL : process.env.OWNER_EMAIL)!);
  await page.locator('input[name=password]').fill((platform ? process.env.ADMIN_PASSWORD : process.env.OWNER_PASSWORD)!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

test('HR can find the monthly payroll readiness view from Attendance', async ({ page }) => {
  await signIn(page);
  await page.goto('/attendance?tab=monthly');
  await expect(page.getByRole('heading', { name: 'Payroll readiness', exact: true })).toBeVisible();
  await page.goto('/attendance?tab=corrections');
  await expect(page.getByRole('heading', { name: 'Missing punch corrections', exact: true })).toBeVisible();
});

test('HR can open a quarterly appraisal cycle in Performance', async ({ page, browser }) => {
  const admin = await browser.newContext({ baseURL: 'http://localhost:3001' });
  try {
    await signIn(await admin.newPage(), true);
    const identity = await admin.request.get('/api/auth/me');
    expect(identity.ok()).toBeTruthy();
    const headers = { 'X-CSRF-Token': (await identity.json()).csrf };
    const companies = await admin.request.get('/api/platform/companies?q=' + encodeURIComponent(process.env.DEMO_COMPANY_CODE!));
    expect(companies.ok(), await companies.text()).toBeTruthy();
    const company = (await companies.json()).items.find((item: { code: string }) => item.code === process.env.DEMO_COMPANY_CODE);
    expect(company).toBeDefined();
    const changePlan = (plan: string) => admin.request.patch('/api/platform/companies/' + company.id, {
      headers, data: { plan, status: company.status, employeeLimit: company.employeeLimit, expiresAt: company.expiresAt?.slice(0, 10) ?? null }
    });
    const upgrade = await changePlan('ENTERPRISE');
    expect(upgrade.ok(), await upgrade.text()).toBeTruthy();
    try {
      await signIn(page);
      await page.goto('/goals');
      await page.getByRole('button', { name: 'Appraisals', exact: true }).click();
      await page.getByRole('button', { name: 'Open a cycle', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: 'Open cycle', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Assign employee', exact: true })).toBeVisible();
    } finally {
      const restore = await changePlan(company.plan);
      expect(restore.ok(), await restore.text()).toBeTruthy();
    }
  } finally {
    await admin.close();
  }
});
