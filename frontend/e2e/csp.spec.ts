import { bikeTools, PROJECT_ID } from './fixtures/bike-manager';
import { expect, test } from './support/test';

test('Monaco runs under the production CSP with blob: workers', async ({ page }) => {
  const workers: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));

  const tool = bikeTools().find((t) => t.name === 'get_fuel_records')!;
  const response = await page.goto(`/projects/${PROJECT_ID}/builder/tools/${tool.id}`);
  const csp = response?.headers()['content-security-policy'] ?? '';
  expect(csp).toContain("script-src 'self';");
  expect(csp).toContain("worker-src 'self' blob:");

  await expect(page.getByTestId('tool-editor-title')).toHaveText('get_fuel_records');
  await page.getByRole('tab', { name: /JSON Schema/ }).click();
  const editor = page.locator('.monaco-editor').first();
  await expect(editor).toBeVisible();
  await expect(editor).toContainText('"bike_id"');
  await expect.poll(() => workers.length).toBeGreaterThan(0);
  expect(workers.every((url) => url.startsWith('blob:'))).toBe(true);
});
