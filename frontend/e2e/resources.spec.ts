import type { Resource } from '../src/app/core/models/api';
import type { ResourceSpec } from '../src/app/core/models/manifest';
import { BIKE_MANIFEST, NOW, PROJECT_ID } from './fixtures/bike-manager';
import { expect, test } from './support/test';

const RESOURCE_ID = '5b0c7d2e-8f1a-4c3b-9d6e-2a4f6b8c0d13';

function resourceFrom(spec: ResourceSpec): Resource {
  return {
    id: RESOURCE_ID,
    projectId: PROJECT_ID,
    name: spec.name,
    uri: spec.uri,
    description: spec.description ?? '',
    mimeType: spec.mimeType ?? 'application/json',
    enabled: spec.enabled ?? true,
    spec,
    position: 0,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

test('types the variables of a resource URI template', async ({ page, api }) => {
  let stored = resourceFrom(BIKE_MANIFEST.resources![0]);
  api.on('GET', '/projects/:id/resources', () => ({ json: [stored] }));
  api.on('PUT', '/projects/:id/resources/:resourceId', (req) => ({
    json: (stored = resourceFrom(req.body as ResourceSpec)),
  }));

  await page.goto(`/projects/${PROJECT_ID}/builder/resources`);
  await page.getByRole('table').getByText('bike_summary').click();

  const types = page.getByTestId('resource-parameter-types');
  await expect(types.getByRole('combobox', { name: 'bike_id' })).toHaveValue('integer');

  await page
    .getByTestId('resource-uri')
    .getByRole('textbox')
    .fill('bikes://{bike_id}/summary/{year}');
  await expect(types.getByRole('combobox', { name: 'year' })).toHaveValue('string');
  await types.getByRole('combobox', { name: 'year' }).selectOption('integer');
  await page.getByTestId('save-resource').click();

  await expect(page.getByTestId('toast').filter({ hasText: 'Resource saved' })).toBeVisible();
  await expect(page.getByRole('table')).toContainText('bikes://{bike_id}/summary/{year}');
  const [put] = api.callsTo('PUT', `/projects/${PROJECT_ID}/resources/${RESOURCE_ID}`);
  expect(put.body).toMatchObject({ uri: 'bikes://{bike_id}/summary/{year}' });
  expect(put.body.parameterTypes).toEqual({ bike_id: 'integer', year: 'integer' });
});
