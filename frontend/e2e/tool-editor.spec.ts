import type { Page } from '@playwright/test';
import { PROJECT_ID } from './fixtures/bike-manager';
import { expect, test } from './support/test';

async function addParameter(page: Page, kind: RegExp): Promise<void> {
  await page.getByRole('button', { name: 'Add parameter' }).click();
  await page.getByRole('menuitem', { name: kind }).click();
}

test('adds String, Enum and Date parameters to a new tool and saves it', async ({ page, api }) => {
  await page.goto(`/projects/${PROJECT_ID}/builder/tools/new`);
  await expect(page.getByTestId('tool-editor')).toBeVisible();

  await page.getByTestId('tool-name').getByRole('textbox').fill('log_service_visit');
  await page
    .getByTestId('tool-description')
    .getByRole('textbox')
    .fill('Record a workshop visit for a bike, with the kind of service and the date it happened.');

  await page.getByRole('tab', { name: /Parameters/ }).click();
  const builder = page.getByTestId('input-builder');

  await addParameter(page, /^String/);
  await builder.getByRole('textbox', { name: 'Parameter 1 name' }).fill('workshop');
  await builder.getByRole('checkbox', { name: 'Parameter 1 required' }).check();

  await addParameter(page, /^Enum/);
  await builder.getByRole('textbox', { name: 'Parameter 2 name' }).fill('service_type');
  const values = builder.getByRole('textbox', { name: 'Add allowed value for service_type' });
  for (const value of ['oil_change', 'chain_adjustment', 'full_service']) {
    await values.fill(value);
    await values.press('Enter');
  }
  await expect(
    builder.getByRole('button', { name: 'Remove value chain_adjustment' }),
  ).toBeVisible();

  await addParameter(page, /^Date(?!Time)/);
  await builder.getByRole('textbox', { name: 'Parameter 3 name' }).fill('serviced_at');
  await builder.getByRole('checkbox', { name: 'Parameter 3 required' }).check();
  await expect(builder).toContainText('format: date');

  await page.getByTestId('save-tool').click();

  await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT_ID}/builder/tools/[0-9a-f-]{36}$`));
  await expect(
    page.getByTestId('toast').filter({ hasText: 'log_service_visit created' }),
  ).toBeVisible();
  await expect(page.getByTestId('tool-editor-title')).toHaveText('log_service_visit');
  await expect(page.getByTestId('unsaved-badge')).toHaveCount(0);

  const [create] = api.callsTo('POST', `/projects/${PROJECT_ID}/tools`);
  expect(create.body).toMatchObject({
    name: 'log_service_visit',
    description:
      'Record a workshop visit for a bike, with the kind of service and the date it happened.',
    operation: 'read',
    input: {
      type: 'object',
      properties: {
        workshop: { type: 'string' },
        service_type: { type: 'string', enum: ['oil_change', 'chain_adjustment', 'full_service'] },
        serviced_at: { type: 'string', format: 'date' },
      },
      required: ['workshop', 'serviced_at'],
    },
  });
  expect(Object.keys(create.body.input.properties)).toEqual([
    'workshop',
    'service_type',
    'serviced_at',
  ]);
});
