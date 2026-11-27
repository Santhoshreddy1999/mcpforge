import {
  cleanValue,
  errorsByPath,
  exampleValue,
  getIn,
  initialValue,
  isoToLocalInput,
  localInputToIso,
  normalizeSchema,
  parseNumberInput,
  removeAt,
  setIn,
  validateForm,
  widgetFor,
} from './schema-form';
import type { JsonSchema, JsonSchemaObject } from './validator';

const addFuel: JsonSchemaObject = {
  type: 'object',
  properties: {
    bike_id: { type: 'integer', minimum: 1 },
    filled_at: { type: 'string', format: 'date' },
    litres: { type: 'number', exclusiveMinimum: 0 },
    full_tank: { type: 'boolean', default: true },
    fuel: { type: 'string', enum: ['petrol', 'diesel'] },
    station: { anyOf: [{ type: 'string', maxLength: 80 }, { type: 'null' }] },
    receipt: {
      type: 'object',
      properties: { amount: { type: 'number' }, currency: { type: 'string', default: 'EUR' } },
      required: ['amount'],
    },
    tags: { type: 'array', items: { type: 'string' } },
  },
  required: ['bike_id', 'filled_at', 'litres', 'tags'],
};

describe('generated tool forms', () => {
  it('picks a widget per schema node', () => {
    const props = addFuel.properties as Record<string, JsonSchemaObject>;
    expect(widgetFor(props['bike_id'])).toBe('integer');
    expect(widgetFor(props['filled_at'])).toBe('date');
    expect(widgetFor(props['litres'])).toBe('number');
    expect(widgetFor(props['full_tank'])).toBe('boolean');
    expect(widgetFor(props['fuel'])).toBe('enum');
    expect(widgetFor(normalizeSchema(props['station'], addFuel))).toBe('text');
    expect(widgetFor(props['receipt'])).toBe('object');
    expect(widgetFor(props['tags'])).toBe('array');
    expect(widgetFor({ type: 'string', format: 'date-time' })).toBe('datetime');
    expect(widgetFor({ type: 'string', maxLength: 2000 })).toBe('textarea');
    expect(widgetFor({ type: 'object' })).toBe('json');
  });

  it('resolves $ref and collapses nullable unions', () => {
    const root: JsonSchema = { $defs: { Plate: { type: 'string', pattern: '^[A-Z0-9-]+$' } } };
    expect(normalizeSchema({ $ref: '#/$defs/Plate', description: 'Registration' }, root)).toEqual({
      type: 'string',
      pattern: '^[A-Z0-9-]+$',
      description: 'Registration',
    });
    expect(
      normalizeSchema(
        { anyOf: [{ $ref: '#/$defs/Plate' }, { type: 'null' }], title: 'Plate' },
        root,
      ),
    ).toEqual({
      type: 'string',
      pattern: '^[A-Z0-9-]+$',
      title: 'Plate',
    });
  });

  it('starts from declared defaults and empty required containers', () => {
    expect(initialValue(addFuel)).toEqual({
      full_tank: true,
      receipt: { currency: 'EUR' },
      tags: [],
    });
  });

  it('produces example arguments that satisfy the schema, nested objects with required fields only', () => {
    const example = exampleValue(addFuel);
    expect(validateForm(addFuel, example)).toEqual([]);
    expect(example).toMatchObject({
      bike_id: 1,
      fuel: 'petrol',
      full_tank: true,
      receipt: { amount: 1.5 },
    });
  });

  it('updates nested values immutably', () => {
    const value = { receipt: { amount: 10 }, tags: ['a', 'b', 'c'] };
    const next = setIn(value, ['receipt', 'currency'], 'USD');
    expect(next).toEqual({ receipt: { amount: 10, currency: 'USD' }, tags: ['a', 'b', 'c'] });
    expect(value.receipt).toEqual({ amount: 10 });
    expect(next.tags).toBe(value.tags);

    expect(setIn(next, ['receipt', 'currency'], undefined)).toEqual({
      receipt: { amount: 10 },
      tags: ['a', 'b', 'c'],
    });
    expect(setIn({}, ['legs', 0, 'from'], 'Berlin')).toEqual({ legs: [{ from: 'Berlin' }] });
    expect(removeAt(value, ['tags'], 1).tags).toEqual(['a', 'c']);
    expect(getIn(value, ['receipt', 'amount'])).toBe(10);
    expect(getIn(value, ['missing', 'deep'])).toBeUndefined();
  });

  it('drops empty inputs before validating and sending', () => {
    expect(
      cleanValue({
        station: '',
        litres: 5,
        receipt: { amount: undefined },
        tags: ['x', undefined],
      }),
    ).toEqual({
      litres: 5,
      receipt: {},
      tags: ['x'],
    });
    const errors = errorsByPath(
      validateForm(addFuel, {
        bike_id: 0,
        filled_at: '',
        litres: 1,
        tags: [],
        receipt: { amount: 2 },
      }),
    );
    expect(errors.get('bike_id')).toBe('Must be ≥ 1.');
    expect(errors.get('filled_at')).toBe('filled_at is required.');
  });

  it('parses number inputs strictly', () => {
    expect(parseNumberInput('', true)).toEqual({ value: undefined, error: null });
    expect(parseNumberInput(' 42 ', true)).toEqual({ value: 42, error: null });
    expect(parseNumberInput('4.5', true)).toEqual({
      value: undefined,
      error: 'Enter a whole number.',
    });
    expect(parseNumberInput('4.5', false)).toEqual({ value: 4.5, error: null });
    expect(parseNumberInput('abc', false).error).toBe('Enter a number.');
  });

  it('converts between RFC 3339 and datetime-local inputs', () => {
    const local = isoToLocalInput('2026-11-27T10:30:00Z');
    expect(local).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(localInputToIso(local)).toBe('2026-11-27T10:30:00Z');
    expect(isoToLocalInput('nonsense')).toBe('');
    expect(localInputToIso('')).toBeUndefined();
  });
});
