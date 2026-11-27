import type { SchemaNode } from '../../core/models/manifest';
import { validateSchemaNode } from './manifest-validation';
import {
  changeKind,
  fieldsToObjectSchema,
  newField,
  schemaToFields,
  typeLabel,
  validateFields,
  type FieldModel,
} from './schema-fields';

function field(partial: Partial<FieldModel> & Pick<FieldModel, 'name' | 'kind'>): FieldModel {
  return { ...newField(partial.kind, partial.name), ...partial };
}

describe('parameter builder model', () => {
  it('turns String, Enum and Date parameters into a JSON Schema object', () => {
    const schema = fieldsToObjectSchema([
      field({
        name: 'station',
        kind: 'string',
        required: true,
        description: ' Fuel station name ',
        maxLength: 80,
      }),
      field({
        name: 'fuel',
        kind: 'enum',
        enumValues: ['petrol', ' diesel ', ''],
        defaultValue: 'petrol',
      }),
      field({ name: 'filled_at', kind: 'date', required: true }),
    ]);

    expect(schema).toEqual({
      type: 'object',
      properties: {
        station: { type: 'string', description: 'Fuel station name', maxLength: 80 },
        fuel: { type: 'string', enum: ['petrol', 'diesel'], default: 'petrol' },
        filled_at: { type: 'string', format: 'date' },
      },
      required: ['station', 'filled_at'],
      additionalProperties: false,
    });
    expect(validateSchemaNode(schema)).toEqual([]);
  });

  it('maps DateTime, integer enums, arrays and nested objects', () => {
    const schema = fieldsToObjectSchema([
      field({ name: 'at', kind: 'datetime' }),
      field({ name: 'rating', kind: 'enum', enumType: 'integer', enumValues: ['1', '2', 'x'] }),
      field({
        name: 'ids',
        kind: 'array',
        items: field({ name: 'item', kind: 'integer', minimum: 1 }),
        uniqueItems: true,
      }),
      field({
        name: 'cost',
        kind: 'object',
        properties: [field({ name: 'amount', kind: 'number', required: true, minimum: 0 })],
      }),
    ]);

    expect(schema.properties).toEqual({
      at: { type: 'string', format: 'date-time' },
      rating: { type: 'integer', enum: [1, 2] },
      ids: { type: 'array', items: { type: 'integer', minimum: 1 }, uniqueItems: true },
      cost: {
        type: 'object',
        properties: { amount: { type: 'number', minimum: 0 } },
        required: ['amount'],
        additionalProperties: false,
      },
    });
    expect(validateSchemaNode(schema)).toEqual([]);
  });

  it('round-trips schemas, keeping keywords the builder does not edit', () => {
    const source: SchemaNode = {
      type: 'object',
      properties: {
        bike_id: { type: 'integer', minimum: 1, description: 'Bike to update', examples: [7] },
        filled_at: { type: 'string', format: 'date' },
        fuel: { type: 'string', enum: ['petrol', 'diesel'] },
        odometer: { type: 'number', exclusiveMinimum: 0 },
        tags: { type: 'array', items: { type: 'string', maxLength: 20 }, maxItems: 5 },
      },
      required: ['bike_id', 'filled_at'],
      additionalProperties: false,
    } as SchemaNode;

    const fields = schemaToFields(source);
    expect(fields.map((f) => [f.name, f.kind, f.required])).toEqual([
      ['bike_id', 'integer', true],
      ['filled_at', 'date', true],
      ['fuel', 'enum', false],
      ['odometer', 'number', false],
      ['tags', 'array', false],
    ]);
    expect(fieldsToObjectSchema(fields)).toEqual(source);
  });

  it('drops keywords that no longer apply when the kind changes', () => {
    const text = field({
      name: 'code',
      kind: 'string',
      minLength: 2,
      pattern: '^[A-Z]+$',
      description: 'Code',
    });
    const asEnum = changeKind(text, 'enum');
    expect(asEnum).toMatchObject({
      name: 'code',
      kind: 'enum',
      enumValues: [],
      description: 'Code',
    });
    expect(asEnum.pattern).toBeUndefined();
    expect(asEnum.minLength).toBeUndefined();
    expect(changeKind(text, 'array').items?.kind).toBe('string');
  });

  it('flags names, duplicates, empty enums and inverted ranges', () => {
    const issues = validateFields([
      field({ name: '', kind: 'string' }),
      field({ name: '1st', kind: 'string' }),
      field({ name: 'fuel', kind: 'enum', enumValues: [] }),
      field({ name: 'fuel', kind: 'string' }),
      field({ name: 'rating', kind: 'enum', enumType: 'integer', enumValues: ['1', 'two', '1'] }),
      field({ name: 'litres', kind: 'number', minimum: 10, maximum: 1 }),
      field({ name: 'plate', kind: 'string', pattern: '([' }),
      field({
        name: 'nested',
        kind: 'object',
        properties: [field({ name: 'bad name', kind: 'string' })],
      }),
    ]).map((i) => i.message);

    expect(issues).toEqual([
      'Give this parameter a name.',
      'Use letters, digits and underscores, starting with a letter.',
      'Add at least one allowed value.',
      '“fuel” is already used.',
      'Allowed values must be unique.',
      'Integer enums only accept whole numbers.',
      'Minimum is greater than maximum.',
      'Pattern is not a valid regular expression.',
      'Use letters, digits and underscores, starting with a letter.',
    ]);
  });

  it('describes types briefly for tables', () => {
    expect(typeLabel({ type: 'string', format: 'date' })).toBe('date');
    expect(typeLabel({ type: 'array', items: { type: 'integer' } })).toBe('array<integer>');
    expect(typeLabel({ type: 'string', enum: ['a', 'b'] })).toBe('enum(2)');
    expect(typeLabel({ type: 'string', format: 'email' })).toBe('string · email');
    expect(typeLabel(null)).toBe('any');
  });
});
