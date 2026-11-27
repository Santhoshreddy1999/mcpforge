import { PASSWORD, USER } from './fixtures/bike-manager';
import { expect, test } from './support/test';

test.describe('sign-in', () => {
  test.use({ signedIn: false });

  test('redirects to login, signs in and shows the dashboard KPIs', async ({ page, api }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/login\?returnUrl=%2Foverview$/);

    await page.getByLabel('Email').fill(USER.email);
    await page.getByLabel('Password').fill('wrong-password-123');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('login-error')).toBeVisible();

    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();

    await expect(page).toHaveURL(/\/overview$/);
    await expect(page.getByTestId('kpi-projects').getByTestId('stat-value')).toHaveText('1');
    await expect(page.getByTestId('kpi-servers').getByTestId('stat-value')).toHaveText('1 / 1');
    await expect(page.getByTestId('kpi-executions').getByTestId('stat-value')).toHaveText('1,284');
    await expect(page.getByTestId('kpi-error-rate').getByTestId('stat-value')).toHaveText('1.3%');
    await expect(page.getByTestId('kpi-latency').getByTestId('stat-value')).toHaveText('86 ms');
    await expect(page.getByTestId('kpi-deployments').getByTestId('stat-value')).toHaveText('1');
    await expect(page.getByTestId('onboarding')).toHaveCount(0);

    const login = api.callsTo('POST', '/auth/login');
    expect(login).toHaveLength(2);
    expect(login[1].body).toEqual({ email: USER.email, password: PASSWORD });
    const dashboard = api.callsTo('GET', '/dashboard');
    expect(dashboard.length).toBeGreaterThan(0);
    expect(dashboard.at(-1)!.query).toContain('organizationId=');
  });
});

test('restores the session from the stored refresh token', async ({ page, api }) => {
  await page.goto('/');
  await expect(page.getByTestId('kpi-projects').getByTestId('stat-value')).toHaveText('1');
  expect(api.callsTo('POST', '/auth/refresh')).toHaveLength(1);
  expect(api.callsTo('POST', '/auth/login')).toHaveLength(0);
});
