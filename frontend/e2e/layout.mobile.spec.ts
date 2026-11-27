import { bikeTools, PROJECT_ID } from './fixtures/bike-manager';
import { expect, test } from './support/test';

const PATHS = [
  '/overview',
  '/projects',
  '/projects/new',
  `/projects/${PROJECT_ID}/builder/overview`,
  `/projects/${PROJECT_ID}/builder/tools/${bikeTools()[2].id}`,
  `/projects/${PROJECT_ID}/builder/versions`,
  `/playground?project=${PROJECT_ID}`,
  '/deployments',
  '/monitoring',
  '/settings/profile',
];

for (const path of PATHS) {
  test(`fits a phone screen: ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('main').getByRole('heading', { level: 1 }).first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(0);
  });
}
