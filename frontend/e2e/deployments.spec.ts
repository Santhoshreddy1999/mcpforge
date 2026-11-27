import { bikeProject, bikeVersions, PROJECT_ID, VERSION_IDS } from './fixtures/bike-manager';
import { expect, test } from './support/test';

const DRAFT_PROJECT_ID = '5d7f9b1e-3a5c-4e7a-9c1e-3b5d7f9a1c22';

test('the create dialog only offers approved versions', async ({ page, api }) => {
  api.state.projects.push(
    bikeProject({
      id: DRAFT_PROJECT_ID,
      name: 'Expense Tracker',
      slug: 'expense-tracker',
      latestVersion: undefined,
    }),
  );
  api.state.versions.set(DRAFT_PROJECT_ID, [
    {
      ...bikeVersions()[0],
      id: '5d7f9b1e-3a5c-4e7a-9c1e-3b5d7f9a1c23',
      projectId: DRAFT_PROJECT_ID,
      status: 'GENERATED',
    },
  ]);

  await page.goto('/deployments');
  await expect(page.getByTestId('deployment-list')).toContainText('Bike Manager');

  await page.getByTestId('new-deployment').click();
  const dialog = page.getByRole('dialog');
  const project = dialog.getByTestId('deploy-project').getByRole('combobox');
  await project.selectOption({ label: 'Expense Tracker' });
  await expect(dialog.getByTestId('no-approved-versions')).toBeVisible();
  await expect(dialog.getByTestId('deploy-version')).toHaveCount(0);
  await expect(dialog.getByTestId('confirm-deploy')).toBeDisabled();

  await project.selectOption({ label: 'Bike Manager' });
  const version = dialog.getByTestId('deploy-version').getByRole('combobox');
  // Bike Manager has 0.1.2 (GENERATED), 0.1.1 (REJECTED) and 0.1.0 (APPROVED).
  await expect(version.locator('option')).toHaveText([
    'v0.1.0 · #1 · 3 tools · approved Nov 24, 2026',
  ]);
  await expect(version).toHaveValue(VERSION_IDS[0]);
  await expect(dialog).toContainText('2 pending or rejected versions are hidden');
  await expect(dialog.getByTestId('deploy-environment').getByRole('combobox')).toHaveValue(
    'production',
  );

  await dialog.getByTestId('confirm-deploy').click();
  await expect(page).toHaveURL(new RegExp(`/deployments/${PROJECT_ID}/[0-9a-f-]{36}$`));
  await expect(page.getByTestId('toast').filter({ hasText: 'Deployment started' })).toBeVisible();

  const [create] = api.callsTo('POST', `/projects/${PROJECT_ID}/deployments`);
  expect(create.body).toEqual({
    versionId: VERSION_IDS[0],
    target: 'docker',
    environment: 'production',
  });
});
