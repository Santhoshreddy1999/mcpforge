import { formatPath, validateSchema, type JsonSchema } from './validator';

function messages(schema: JsonSchema, value: unknown): string[] {
  return validateSchema(schema, value).map(
    (e) => `${formatPath(e.path) || '(root)'}: ${e.message}`,
  );
}

describe('validateSchema', () => {
  const tool: JsonSchema = {
    type: 'object',
    properties: {
      bike_id: { type: 'integer', minimum: 1 },
      filled_at: { type: 'string', format: 'date' },
      litres: { type: 'number', exclusiveMinimum: 0, maximum: 100 },
      fuel: { type: 'string', enum: ['petrol', 'diesel', 'electric'] },
      notes: { type: 'string', maxLength: 10 },
      tags: {
        type: 'array',
        items: { type: 'string', minLength: 1 },
        uniqueItems: true,
        maxItems: 3,
      },
    },
    required: ['bike_id', 'filled_at'],
    additionalProperties: false,
  };

  it('accepts valid arguments', () => {
    expect(
      messages(tool, {
        bike_id: 3,
        filled_at: '2026-11-27',
        litres: 12.5,
        fuel: 'petrol',
        tags: ['trip'],
      }),
    ).toEqual([]);
  });

  it('reports every problem with its path', () => {
    expect(
      messages(tool, {
        bike_id: 0,
        filled_at: '27/11/2026',
        litres: 0,
        fuel: 'lpg',
        notes: 'way too long text',
        tags: ['a', 'a', ''],
        extra: true,
      }),
    ).toEqual([
      'bike_id: Must be ≥ 1.',
      'filled_at: Must be a valid date.',
      'litres: Must be > 0.',
      'fuel: Must be one of: "petrol", "diesel", "electric".',
      'notes: Must be at most 10 characters.',
      'tags[1]: Items must be unique.',
      'tags[2]: Must not be empty.',
      'extra: Unknown property "extra".',
    ]);
  });

  it('reports missing required properties at the property path', () => {
    expect(messages(tool, { bike_id: 1 })).toEqual(['filled_at: filled_at is required.']);
  });

  it('stops at type mismatches instead of cascading', () => {
    expect(messages(tool, { bike_id: '3', filled_at: '2026-11-27' })).toEqual([
      'bike_id: Expected integer, got string.',
    ]);
    expect(messages({ type: 'integer' }, 2.5)).toEqual(['(root): Expected integer, got number.']);
    expect(messages({ type: 'number' }, 2)).toEqual([]);
  });

  it('validates date-time, email, uri and uuid formats', () => {
    expect(messages({ type: 'string', format: 'date-time' }, '2026-11-27T10:30:00Z')).toEqual([]);
    expect(messages({ type: 'string', format: 'date-time' }, '2026-11-27T10:30:00+01:00')).toEqual(
      [],
    );
    expect(messages({ type: 'string', format: 'date-time' }, '2026-11-27')).toHaveLength(1);
    expect(messages({ type: 'string', format: 'email' }, 'ada@example')).toHaveLength(1);
    expect(messages({ type: 'string', format: 'uri' }, 'https://bikes.example.com/api')).toEqual(
      [],
    );
    expect(messages({ type: 'string', format: 'uuid' }, 'not-a-uuid')).toHaveLength(1);
  });

  it('follows local $refs', () => {
    const schema: JsonSchema = {
      $defs: {
        Money: { type: 'object', properties: { amount: { type: 'number' } }, required: ['amount'] },
      },
      type: 'object',
      properties: { total: { $ref: '#/$defs/Money' } },
    };
    expect(messages(schema, { total: {} })).toEqual(['total.amount: amount is required.']);
  });

  it('treats anyOf [X, null] as an optional X with X’s errors', () => {
    const schema: JsonSchema = { anyOf: [{ type: 'string', maxLength: 3 }, { type: 'null' }] };
    expect(messages(schema, null)).toEqual([]);
    expect(messages(schema, 'abcd')).toEqual(['(root): Must be at most 3 characters.']);
  });

  it('uses the discriminator to pick the oneOf branch', () => {
    const schema: JsonSchema = {
      $defs: {
        Http: {
          type: 'object',
          properties: { type: { const: 'http' }, integration: { type: 'string' } },
          required: ['integration'],
        },
        Static: { type: 'object', properties: { type: { const: 'static' }, value: {} } },
      },
      oneOf: [{ $ref: '#/$defs/Http' }, { $ref: '#/$defs/Static' }],
      discriminator: {
        propertyName: 'type',
        mapping: { http: '#/$defs/Http', static: '#/$defs/Static' },
      },
    };
    expect(messages(schema, { type: 'static', value: 1 })).toEqual([]);
    expect(messages(schema, { type: 'http' })).toEqual(['integration: integration is required.']);
    expect(messages(schema, { type: 'grpc' })).toEqual(['type: Must be one of: http, static.']);
  });

  it('handles patterns, multipleOf, boolean schemas and not', () => {
    expect(messages({ type: 'string', pattern: '^[a-z_]+$' }, 'Bad Name')).toEqual([
      '(root): Must match the pattern ^[a-z_]+$.',
    ]);
    expect(messages({ type: 'number', multipleOf: 0.01 }, 10.25)).toEqual([]);
    expect(messages({ type: 'number', multipleOf: 0.5 }, 10.25)).toHaveLength(1);
    expect(messages(false, 1)).toEqual(['(root): No value is allowed here.']);
    expect(messages({ not: { const: 'root' } }, 'root')).toEqual([
      '(root): This value is not allowed.',
    ]);
  });
});

describe('formatPath', () => {
  it('renders object keys and array indexes', () => {
    expect(formatPath(['tools', 0, 'input', 'properties', 'bike_id'])).toBe(
      'tools[0].input.properties.bike_id',
    );
    expect(formatPath([])).toBe('');
  });
});
