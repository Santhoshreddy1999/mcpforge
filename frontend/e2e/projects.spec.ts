import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

/** Card-style radio options: the native input is visually hidden, so click the card like a user. */
async function choose(page: Page, group: string, option: string): Promise<void> {
  const radios = page.getByRole('group', { name: group });
  await radios.getByText(option, { exact: true }).click();
  await expect(radios.getByRole('radio', { name: new RegExp(`^${option}`) })).toBeChecked();
}

test.describe('projects', () => {
  test.use({ scenario: 'empty' });

  test('shows the empty state and creates a project with the wizard', async ({ page, api }) => {
    await page.goto('/projects');
    await expect(page.getByText('No projects yet')).toBeVisible();
    await expect(page.getByTestId('project-grid')).toHaveCount(0);

    await page.getByTestId('empty-create-project').click();
    await expect(page).toHaveURL(/\/projects\/new$/);

    // Step 1 refuses to continue without a name.
    await page.getByTestId('wizard-next').click();
    await expect(page.getByText('Give the project a name.')).toBeVisible();
    await page.getByTestId('wizard-name').getByRole('textbox').fill('Fleet Service Desk');
    await page
      .getByLabel('What should this server let an AI do?')
      .fill('Look up bikes and schedule repairs for the rental fleet.');
    await page.getByTestId('wizard-next').click();

    await expect(page.getByTestId('wizard')).toContainText('Step 2 of 6');
    await choose(page, 'Language of the generated server', 'TypeScript');
    await expect(page.getByRole('checkbox', { name: 'SSE (legacy)' })).toBeDisabled();
    await page.getByTestId('wizard-next').click();

    await choose(page, 'Connect a database', 'PostgreSQL');
    await expect(page.getByText('Read-only by default')).toBeVisible();
    await page.getByTestId('wizard-next').click();

    await expect(page.getByTestId('wizard')).toContainText('Step 4 of 6');
    await page.getByTestId('wizard-next').click();

    await choose(page, 'How clients authenticate', 'API key');
    await choose(page, 'Where you plan to run it', 'Kubernetes');
    await page.getByTestId('wizard-next').click();

    const review = page.getByTestId('wizard');
    await expect(review).toContainText('Fleet Service Desk');
    await expect(review).toContainText('TypeScript');
    await expect(review).toContainText('PostgreSQL');
    await expect(review).toContainText('Kubernetes');

    await page.getByTestId('wizard-create').click();
    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}\/builder\/overview$/);
    await expect(page.getByTestId('builder-title')).toContainText('Fleet Service Desk');
    await expect(
      page.getByTestId('toast').filter({ hasText: 'Fleet Service Desk created' }),
    ).toBeVisible();

    const [create] = api.callsTo('POST', '/projects');
    expect(create.body).toEqual({
      name: 'Fleet Service Desk',
      description: 'Look up bikes and schedule repairs for the rental fleet.',
      language: 'typescript',
      organizationId: expect.any(String),
      wizard: {
        databaseType: 'postgres',
        authMethod: 'api_key',
        deploymentPreference: 'kubernetes',
        transports: ['streamable-http', 'stdio'],
      },
    });

    await page.goto('/projects');
    await expect(page.getByTestId('project-grid')).toContainText('Fleet Service Desk');
  });
});
