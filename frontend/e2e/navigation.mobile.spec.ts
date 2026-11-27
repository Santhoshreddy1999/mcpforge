import { expect, test } from './support/test';

test('uses a navigation drawer on small screens', async ({ page }) => {
  await page.goto('/overview');
  await expect(page.getByTestId('kpi-projects')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Sidebar' })).toBeHidden();

  const drawer = page.getByTestId('nav-drawer');
  await expect(drawer).toHaveCount(0);
  await page.getByTestId('open-nav').click();
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole('navigation', { name: 'Main' })).toBeVisible();

  await drawer.getByRole('link', { name: 'Deployments' }).click();
  await expect(page).toHaveURL(/\/deployments$/);
  await expect(drawer).toHaveCount(0);
  await expect(page.getByTestId('deployment-list')).toBeVisible();

  await page.getByTestId('open-nav').click();
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);

  await page.getByTestId('open-nav').click();
  await drawer.getByRole('button', { name: 'Close navigation' }).click();
  await expect(drawer).toHaveCount(0);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(0);
});
