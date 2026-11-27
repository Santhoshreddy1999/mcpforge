import { PROJECT_ID, SERVER_ID, SESSION_ID } from './fixtures/bike-manager';
import { expect, test } from './support/test';

test('connects to the running server, calls tools and shows the JSON-RPC trace', async ({
  page,
  api,
}) => {
  await page.goto(`/playground?project=${PROJECT_ID}`);
  await expect(page.getByTestId('session-status')).toContainText('Not connected');
  await expect(page.getByTestId('playground-server').getByRole('combobox')).toHaveValue(SERVER_ID);

  await page.getByTestId('connect').click();
  await expect(page.getByTestId('session-status')).toContainText('Connected');
  await expect(page.getByTestId('server-info')).toHaveText('Bike Manager');
  expect(api.callsTo('POST', '/playground/sessions')[0].body).toEqual({
    projectId: PROJECT_ID,
    serverId: SERVER_ID,
  });

  const catalog = page.getByTestId('catalog');
  await expect(catalog.getByRole('button', { name: /list_bikes/ })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(
    catalog.getByRole('button', { name: /bikes:\/\/\{bike_id\}\/summary/ }),
  ).toBeVisible();
  await expect(catalog.getByRole('button', { name: /monthly_report/ })).toBeVisible();

  const trace = page.getByTestId('trace-events');
  await expect(trace.getByText('initialize', { exact: true }).first()).toBeVisible();
  await expect(trace.getByText('tools/list', { exact: true }).first()).toBeVisible();

  await page.getByTestId('call-tool').click();
  const result = page.getByRole('region', { name: 'Result' });
  await expect(result.getByTestId('execution-result')).toContainText('Success');
  await expect(result).toContainText('Royal Enfield');
  await expect(trace.getByText('tools/call', { exact: true })).toHaveCount(2);
  expect(api.callsTo('POST', `/playground/sessions/${SESSION_ID}/tools/call`)[0].body).toEqual({
    name: 'list_bikes',
    arguments: {},
  });

  await catalog.getByRole('button', { name: /get_fuel_records/ }).click();
  await page.getByTestId('call-tool').click();
  await expect(page.getByText('bike_id is required.')).toBeVisible();
  expect(api.callsTo('POST', `/playground/sessions/${SESSION_ID}/tools/call`)).toHaveLength(1);

  await page.getByRole('textbox', { name: /^bike_id/ }).fill('1');
  await page.getByTestId('call-tool').click();
  await expect(trace.getByText('tools/call', { exact: true })).toHaveCount(4);
  const calls = api.callsTo('POST', `/playground/sessions/${SESSION_ID}/tools/call`);
  expect(calls).toHaveLength(2);
  expect(calls[1].body).toMatchObject({ name: 'get_fuel_records', arguments: { bike_id: 1 } });

  await trace.getByText('tools/call', { exact: true }).last().click();
  await expect(trace).toContainText('Server → client');

  await page.getByTestId('disconnect').click();
  await expect(page.getByTestId('session-status')).toContainText('Not connected');
  await expect
    .poll(() => api.callsTo('DELETE', `/playground/sessions/${SESSION_ID}`).length)
    .toBe(1);
});
