import { AI_DRAFT } from './fixtures/bike-manager';
import { expect, test } from './support/test';

const DESCRIPTION =
  'I want an MCP server for my bike management application. It should allow me to fetch fuel records, add fuel entries, calculate mileage, view service history, and track expenses.';

test.describe('AI builder', () => {
  test.use({ scenario: 'empty' });

  test('reviews the generated draft and creates the project from it', async ({ page, api }) => {
    await page.goto('/projects/new?mode=ai');

    await page.getByTestId('ai-generate').click();
    await expect(page.getByText('Describe what the server should do.')).toBeVisible();
    expect(api.callsTo('POST', '/ai/spec')).toHaveLength(0);

    await page.getByTestId('ai-description').getByRole('textbox').fill(DESCRIPTION);
    await page.getByTestId('ai-generate').click();

    const draft = page.getByTestId('ai-draft');
    await expect(draft).toBeVisible();
    await expect(draft).toContainText('every tool is a parameterised SQL query');
    await expect(draft).toContainText('Provide BIKES_DB_DSN as a secret');
    await expect(draft).toContainText('get_service_history declares no output schema.');
    await expect(draft).toContainText('template-planner-1');

    const tools = page.getByTestId('draft-tools');
    await expect(tools.getByRole('listitem')).toHaveCount(AI_DRAFT.manifest.tools!.length);
    const writeTool = tools.getByRole('listitem').filter({ hasText: 'add_fuel_entry' });
    await expect(writeTool.getByTestId('requires-approval')).toBeVisible();
    await expect(tools.getByTestId('requires-approval')).toHaveCount(1);

    const name = page.getByRole('textbox', { name: 'Project name' });
    await expect(name).toHaveValue('Bike Manager');
    await name.fill('Bike Manager AI');
    await page.getByTestId('ai-create').click();

    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}\/builder\/overview$/);
    await expect(page.getByTestId('builder-title')).toContainText('Bike Manager AI');

    const [spec] = api.callsTo('POST', '/ai/spec');
    // The provider picker preselects the configured provider (offline templates in the fixture).
    expect(spec.body).toEqual({
      description: DESCRIPTION,
      language: 'python',
      provider: 'offline',
    });
    const [create] = api.callsTo('POST', '/projects');
    expect(create.body).toMatchObject({
      name: 'Bike Manager AI',
      description: AI_DRAFT.manifest.metadata.description,
      domain: 'Personal vehicles',
      language: 'python',
      manifest: { metadata: { name: 'bike-manager' }, tools: AI_DRAFT.manifest.tools },
    });
  });

  test('explains the AI rate limit', async ({ page, api }) => {
    api.on('POST', '/ai/spec', () => ({
      status: 429,
      headers: { 'content-type': 'application/problem+json', 'retry-after': '42' },
      json: {
        type: 'https://mcpforge.dev/problems/rate-limited',
        title: 'Too many requests',
        status: 429,
        code: 'rate_limited',
      },
    }));
    await page.goto('/projects/new?mode=ai');
    await page.getByTestId('ai-description').getByRole('textbox').fill(DESCRIPTION);
    await page.getByTestId('ai-generate').click();
    await expect(
      page.getByText('AI requests are limited to 30 per minute. Try again in 42s.'),
    ).toBeVisible();
  });
});
