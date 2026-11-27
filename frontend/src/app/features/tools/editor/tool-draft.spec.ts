import type { ToolSpec } from '../../../core/models/manifest';
import { newField } from '../../../shared/schema/schema-fields';
import {
  draftFromSpec,
  emptyDraft,
  handlerPlaceholders,
  resetsApproval,
  specFromDraft,
  validateDraft,
} from './tool-draft';

const addFuelEntry: ToolSpec = {
  name: 'add_fuel_entry',
  title: 'Add fuel entry',
  description: 'Record a refuelling for a bike.',
  operation: 'write',
  enabled: true,
  input: {
    type: 'object',
    properties: {
      bike_id: { type: 'integer', minimum: 1 },
      filled_at: { type: 'string', format: 'date' },
      litres: { type: 'number', exclusiveMinimum: 0 },
      fuel: { type: 'string', enum: ['petrol', 'diesel'] },
    },
    required: ['bike_id', 'filled_at', 'litres'],
    additionalProperties: false,
  },
  output: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
  handler: {
    type: 'sql',
    integration: 'bikes_db',
    mode: 'one',
    statement:
      "INSERT INTO fuel_records (bike_id, filled_at, litres, note) VALUES (:bike_id, :filled_at::date, :litres, 'via :mcp') RETURNING id -- :ignored",
  },
  timeoutSeconds: 15,
  access: { scopes: ['fuel:write'] },
  tags: ['fuel'],
  version: '1.2.0',
};

describe('tool drafts', () => {
  it('round-trips a ToolSpec through the editor draft without changes', () => {
    const draft = draftFromSpec(addFuelEntry);
    expect(draft.inputFields.map((f) => f.name)).toEqual([
      'bike_id',
      'filled_at',
      'litres',
      'fuel',
    ]);
    expect(draft.inputExtras).toEqual({ additionalProperties: false });
    expect(draft.outputMode).toBe('object');
    expect(specFromDraft(draft)).toEqual({ ...addFuelEntry });
  });

  it('keeps non-object output schemas as JSON', () => {
    const draft = draftFromSpec({
      ...addFuelEntry,
      output: { type: 'array', items: { type: 'string' } },
    });
    expect(draft.outputMode).toBe('json');
    expect(specFromDraft(draft).output).toEqual({ type: 'array', items: { type: 'string' } });
  });

  it('omits empty optional sections when saving a new tool', () => {
    const draft = {
      ...emptyDraft(),
      name: ' get_bike ',
      description: ' Fetch one bike. ',
      inputFields: [{ ...newField('integer', 'bike_id'), required: true }],
    };
    expect(specFromDraft(draft)).toEqual({
      name: 'get_bike',
      description: 'Fetch one bike.',
      enabled: true,
      operation: 'read',
      input: {
        type: 'object',
        properties: { bike_id: { type: 'integer' } },
        required: ['bike_id'],
        additionalProperties: false,
      },
      output: null,
      handler: { type: 'static', value: { ok: true } },
      version: '1.0.0',
    });
  });

  it('validates names, descriptions, versions, timeouts and handlers', () => {
    const draft = {
      ...emptyDraft(),
      name: 'Get Bike',
      version: 'v1',
      timeoutSeconds: 0,
      handler: {
        type: 'sql' as const,
        integration: 'bikes_db',
        statement: '  ',
        mode: 'many' as const,
      },
      inputFields: [newField('enum', 'fuel')],
    };
    const { errors } = validateDraft(draft);
    expect(errors.name).toMatch(/lowercase letters/);
    expect(errors.description).toMatch(/AI clients read this/);
    expect(errors.version).toMatch(/semantic versioning/);
    expect(errors.timeoutSeconds).toMatch(/at most 600/);
    expect(errors.handler).toBe('Enter the SQL statement to run.');
    expect(errors.input).toBe('Add at least one allowed value.');

    expect(
      validateDraft({ ...draftFromSpec(addFuelEntry) }, ['add_fuel_entry']).errors.name,
    ).toMatch(/already uses/);
    expect(validateDraft(draftFromSpec(addFuelEntry)).errors).toEqual({});
  });

  it('requires an integration for integration-backed handlers', () => {
    const draft = {
      ...draftFromSpec(addFuelEntry),
      handler: { type: 'http' as const, integration: '', method: 'GET' as const, path: '/bikes' },
    };
    expect(validateDraft(draft).errors.handler).toBe('Choose the integration this handler uses.');
  });

  it('finds handler placeholders, ignoring SQL literals, comments and casts', () => {
    expect(handlerPlaceholders(addFuelEntry.handler)).toEqual(['bike_id', 'filled_at', 'litres']);
    expect(
      handlerPlaceholders({
        type: 'http',
        integration: 'bikes_api',
        method: 'GET',
        path: '/bikes/{bike_id}/fuel',
        query: { from: '{from}', limit: '50' },
      }),
    ).toEqual(['bike_id', 'from']);
  });

  it('resets approval only for behaviour changes (mirrors the backend rule)', () => {
    expect(
      resetsApproval(addFuelEntry, {
        ...addFuelEntry,
        description: 'Better words',
        tags: ['fuel', 'write'],
      }),
    ).toBe(false);
    expect(resetsApproval(addFuelEntry, { ...addFuelEntry, operation: 'destructive' })).toBe(true);
    expect(
      resetsApproval(addFuelEntry, { ...addFuelEntry, access: { scopes: ['fuel:admin'] } }),
    ).toBe(true);
    const input = structuredClone(addFuelEntry.input!);
    input.required = ['bike_id'];
    expect(resetsApproval(addFuelEntry, { ...addFuelEntry, input })).toBe(true);
  });
});
