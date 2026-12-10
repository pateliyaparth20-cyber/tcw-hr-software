import { expect, test, type Page } from '@playwright/test';

async function signInAsOwner(page: Page) {
  await page.addInitScript(() => localStorage.setItem('tcw_cookie_consent_v1', 'essential'));
  await page.goto('/login');
  await page.locator('input[name=companyCode]').fill(process.env.DEMO_COMPANY_CODE!);
  await page.locator('input[name=username]').fill(process.env.OWNER_EMAIL!);
  await page.locator('input[name=password]').fill(process.env.OWNER_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

test('HR can turn a hired candidate into an employee draft from Recruitment', async ({ page }) => {
  await signInAsOwner(page);
  const identity = await page.request.get('/api/auth/me');
  expect(identity.ok()).toBeTruthy();
  const headers = { 'X-CSRF-Token': (await identity.json()).csrf };
  const job = await page.request.post('/api/jobs', { headers, data: { title: 'Workflow Test Engineer', location: 'Test office' } });
  expect(job.ok(), await job.text()).toBeTruthy();
  const candidate = await page.request.post('/api/candidates', {
    headers,
    data: {
      jobId: (await job.json()).id, name: 'Riya Sample', email: 'riya.workflow@example.test',
      phone: '9876501234', stage: 'HIRED'
    }
  });
  expect(candidate.ok(), await candidate.text()).toBeTruthy();
  await page.goto('/recruitment');
  await page.getByRole('button', { name: 'Create employee draft', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Create employee draft' });
  await expect(dialog.getByLabel(/first name/i)).toHaveValue('Riya');
  await expect(dialog.getByLabel(/last name/i)).toHaveValue('Sample');
  await expect(dialog.getByLabel(/email/i)).toHaveValue('riya.workflow@example.test');
  await dialog.getByLabel(/employee (id|code)/i).fill('HR-WORKFLOW-RIYA');
  await dialog.getByLabel(/joining date/i).fill('2026-10-05');
  await dialog.getByRole('button', { name: 'Save employee draft', exact: true }).click();
  await page.getByRole('link', { name: 'Open employee profile', exact: true }).click();
  await expect(page).toHaveURL(/\/employees\?employee=/);
  await expect(page.getByRole('dialog')).toContainText('Riya Sample');
  await page.getByRole('button', { name: 'Joining checklist', exact: true }).click();
  await expect(page.getByText(/verify identity and employment documents/i)).toBeVisible();
});
