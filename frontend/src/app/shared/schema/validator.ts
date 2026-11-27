/**
 * Minimal JSON Schema (2020-12) validator covering the keywords used by the MCPForge
 * manifest schema and by tool input/output schemas. It produces readable, path-addressed
 * errors for editors and generated forms; the backend linter stays the source of truth.
 */
export type JsonSchema = boolean | JsonSchemaObject;

export interface JsonSchemaObject {
  $ref?: string;
  $defs?: Record<string, JsonSchema>;
  definitions?: Record<string, JsonSchema>;
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  properties?: Record<string, JsonSchema>;
  patternProperties?: Record<string, JsonSchema>;
  additionalProperties?: JsonSchema;
  required?: string[];
  items?: JsonSchema;
  prefixItems?: JsonSchema[];
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  format?: string;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  multipleOf?: number;
  minProperties?: number;
  maxProperties?: number;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  allOf?: JsonSchema[];
  not?: JsonSchema;
  discriminator?: { propertyName: string; mapping?: Record<string, string> };
  title?: string;
  description?: string;
  default?: unknown;
  examples?: unknown[];
  [keyword: string]: unknown;
}

export type SchemaPath = (string | number)[];

export interface SchemaError {
  path: SchemaPath;
  message: string;
  keyword: string;
}

const MAX_ERRORS = 200;

const FORMATS: Record<string, RegExp> = {
  date: /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/,
  'date-time': /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?([Zz]|[+-]\d{2}:?\d{2})$/,
  time: /^\d{2}:\d{2}(:\d{2}(\.\d+)?)?([Zz]|[+-]\d{2}:?\d{2})?$/,
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  uri: /^[a-zA-Z][a-zA-Z0-9+.-]*:[^\s]*$/,
  uuid: /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/,
};

export function jsonType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function matchesType(value: unknown, type: string): boolean {
  const actual = jsonType(value);
  if (type === 'number') return actual === 'number' || actual === 'integer';
  return actual === type;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  return (
    ka.length === kb.length &&
    ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
  );
}

function describe(value: unknown): string {
  const text = JSON.stringify(value);
  return text && text.length > 40 ? `${text.slice(0, 37)}…` : String(text);
}

export function resolveRef(root: JsonSchema, ref: string): JsonSchema | undefined {
  if (!ref.startsWith('#')) return undefined;
  const parts = ref
    .slice(1)
    .split('/')
    .filter(Boolean)
    .map((p) => decodeURIComponent(p.replace(/~1/g, '/').replace(/~0/g, '~')));
  let node: unknown = root;
  for (const part of parts) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node as JsonSchema | undefined;
}

export function validateSchema(
  schema: JsonSchema,
  value: unknown,
  root: JsonSchema = schema,
): SchemaError[] {
  const errors: SchemaError[] = [];
  validate(schema, value, [], root, errors, 0);
  return errors;
}

function push(errors: SchemaError[], path: SchemaPath, keyword: string, message: string): void {
  if (errors.length < MAX_ERRORS) errors.push({ path, keyword, message });
}

function validate(
  schema: JsonSchema,
  value: unknown,
  path: SchemaPath,
  root: JsonSchema,
  errors: SchemaError[],
  depth: number,
): void {
  if (schema === true || depth > 64) return;
  if (schema === false) {
    push(errors, path, 'false', 'No value is allowed here.');
    return;
  }

  if (schema.$ref) {
    const target = resolveRef(root, schema.$ref);
    if (target !== undefined) validate(target, value, path, root, errors, depth + 1);
  }

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(value, t))) {
      push(errors, path, 'type', `Expected ${types.join(' or ')}, got ${jsonType(value)}.`);
      return;
    }
  }

  if (schema.const !== undefined && !deepEqual(value, schema.const)) {
    push(errors, path, 'const', `Must be ${describe(schema.const)}.`);
  }
  if (schema.enum && !schema.enum.some((option) => deepEqual(option, value))) {
    push(errors, path, 'enum', `Must be one of: ${schema.enum.map(describe).join(', ')}.`);
  }

  if (typeof value === 'string') validateString(schema, value, path, errors);
  if (typeof value === 'number') validateNumber(schema, value, path, errors);
  if (Array.isArray(value)) validateArray(schema, value, path, root, errors, depth);
  else if (typeof value === 'object' && value !== null)
    validateObject(schema, value as Record<string, unknown>, path, root, errors, depth);

  if (schema.allOf)
    for (const sub of schema.allOf) validate(sub, value, path, root, errors, depth + 1);
  if (schema.anyOf) validateAnyOf(schema.anyOf, value, path, root, errors, depth);
  if (schema.oneOf) validateOneOf(schema, value, path, root, errors, depth);
  if (schema.not !== undefined && validateSchema(schema.not, value, root).length === 0) {
    push(errors, path, 'not', 'This value is not allowed.');
  }
}

function validateString(
  schema: JsonSchemaObject,
  value: string,
  path: SchemaPath,
  errors: SchemaError[],
): void {
  const length = [...value].length;
  if (schema.minLength !== undefined && length < schema.minLength) {
    push(
      errors,
      path,
      'minLength',
      schema.minLength === 1
        ? 'Must not be empty.'
        : `Must be at least ${schema.minLength} characters.`,
    );
  }
  if (schema.maxLength !== undefined && length > schema.maxLength) {
    push(errors, path, 'maxLength', `Must be at most ${schema.maxLength} characters.`);
  }
  if (schema.pattern) {
    try {
      if (!new RegExp(schema.pattern, 'u').test(value))
        push(errors, path, 'pattern', `Must match the pattern ${schema.pattern}.`);
    } catch {
      /* invalid pattern in schema: ignore */
    }
  }
  if (schema.format && FORMATS[schema.format] && !FORMATS[schema.format].test(value)) {
    push(errors, path, 'format', `Must be a valid ${schema.format}.`);
  }
}

function validateNumber(
  schema: JsonSchemaObject,
  value: number,
  path: SchemaPath,
  errors: SchemaError[],
): void {
  if (schema.minimum !== undefined && value < schema.minimum)
    push(errors, path, 'minimum', `Must be ≥ ${schema.minimum}.`);
  if (schema.maximum !== undefined && value > schema.maximum)
    push(errors, path, 'maximum', `Must be ≤ ${schema.maximum}.`);
  if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) {
    push(errors, path, 'exclusiveMinimum', `Must be > ${schema.exclusiveMinimum}.`);
  }
  if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) {
    push(errors, path, 'exclusiveMaximum', `Must be < ${schema.exclusiveMaximum}.`);
  }
  if (schema.multipleOf) {
    const ratio = value / schema.multipleOf;
    if (Math.abs(ratio - Math.round(ratio)) > 1e-9)
      push(errors, path, 'multipleOf', `Must be a multiple of ${schema.multipleOf}.`);
  }
}

function validateArray(
  schema: JsonSchemaObject,
  value: unknown[],
  path: SchemaPath,
  root: JsonSchema,
  errors: SchemaError[],
  depth: number,
): void {
  if (schema.minItems !== undefined && value.length < schema.minItems) {
    push(
      errors,
      path,
      'minItems',
      `Needs at least ${schema.minItems} item${schema.minItems === 1 ? '' : 's'}.`,
    );
  }
  if (schema.maxItems !== undefined && value.length > schema.maxItems) {
    push(
      errors,
      path,
      'maxItems',
      `Allows at most ${schema.maxItems} item${schema.maxItems === 1 ? '' : 's'}.`,
    );
  }
  if (schema.uniqueItems) {
    for (let i = 0; i < value.length; i++) {
      for (let j = 0; j < i; j++) {
        if (deepEqual(value[i], value[j])) {
          push(errors, [...path, i], 'uniqueItems', 'Items must be unique.');
          break;
        }
      }
    }
  }
  const prefix = schema.prefixItems ?? [];
  value.forEach((item, index) => {
    const itemSchema = index < prefix.length ? prefix[index] : schema.items;
    if (itemSchema !== undefined)
      validate(itemSchema, item, [...path, index], root, errors, depth + 1);
  });
}

function validateObject(
  schema: JsonSchemaObject,
  value: Record<string, unknown>,
  path: SchemaPath,
  root: JsonSchema,
  errors: SchemaError[],
  depth: number,
): void {
  for (const key of schema.required ?? []) {
    if (!(key in value) || value[key] === undefined)
      push(errors, [...path, key], 'required', `${key} is required.`);
  }
  const count = Object.keys(value).length;
  if (schema.minProperties !== undefined && count < schema.minProperties) {
    push(errors, path, 'minProperties', `Needs at least ${schema.minProperties} entries.`);
  }
  if (schema.maxProperties !== undefined && count > schema.maxProperties) {
    push(errors, path, 'maxProperties', `Allows at most ${schema.maxProperties} entries.`);
  }
  const properties = schema.properties ?? {};
  const patterns = Object.entries(schema.patternProperties ?? {}).map(([pattern, sub]) => {
    try {
      return [new RegExp(pattern, 'u'), sub] as const;
    } catch {
      return null;
    }
  });
  for (const [key, child] of Object.entries(value)) {
    if (child === undefined) continue;
    let matched = false;
    if (key in properties) {
      matched = true;
      validate(properties[key], child, [...path, key], root, errors, depth + 1);
    }
    for (const entry of patterns) {
      if (entry && entry[0].test(key)) {
        matched = true;
        validate(entry[1], child, [...path, key], root, errors, depth + 1);
      }
    }
    if (!matched && schema.additionalProperties !== undefined) {
      if (schema.additionalProperties === false)
        push(errors, [...path, key], 'additionalProperties', `Unknown property "${key}".`);
      else validate(schema.additionalProperties, child, [...path, key], root, errors, depth + 1);
    }
  }
}

function isNullSchema(schema: JsonSchema): boolean {
  return typeof schema === 'object' && schema.type === 'null';
}

function validateAnyOf(
  branches: JsonSchema[],
  value: unknown,
  path: SchemaPath,
  root: JsonSchema,
  errors: SchemaError[],
  depth: number,
): void {
  const results = branches.map((branch) => {
    const branchErrors: SchemaError[] = [];
    validate(branch, value, path, root, branchErrors, depth + 1);
    return branchErrors;
  });
  if (results.some((r) => r.length === 0)) return;
  const meaningful = branches
    .map((b, i) => ({ b, r: results[i] }))
    .filter(({ b }) => !(isNullSchema(b) && value !== null));
  if (meaningful.length === 1) {
    for (const error of meaningful[0].r) push(errors, error.path, error.keyword, error.message);
    return;
  }
  const best = bestBranch(meaningful.map((m) => m.r));
  if (best) for (const error of best) push(errors, error.path, error.keyword, error.message);
  else push(errors, path, 'anyOf', 'Does not match any of the allowed shapes.');
}

function validateOneOf(
  schema: JsonSchemaObject,
  value: unknown,
  path: SchemaPath,
  root: JsonSchema,
  errors: SchemaError[],
  depth: number,
): void {
  const branches = schema.oneOf ?? [];
  const discriminator = schema.discriminator;
  if (discriminator && typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const tag = (value as Record<string, unknown>)[discriminator.propertyName];
    const mapped = typeof tag === 'string' ? discriminator.mapping?.[tag] : undefined;
    if (mapped) {
      const target = resolveRef(root, mapped);
      if (target !== undefined) validate(target, value, path, root, errors, depth + 1);
      return;
    }
    const allowed = Object.keys(discriminator.mapping ?? {});
    push(
      errors,
      [...path, discriminator.propertyName],
      'discriminator',
      tag === undefined
        ? `${discriminator.propertyName} is required.`
        : `Must be one of: ${allowed.join(', ')}.`,
    );
    return;
  }
  const results = branches.map((branch) => validateSchema(branch, value, root));
  const passing = results.filter((r) => r.length === 0).length;
  if (passing === 1) return;
  if (passing > 1) {
    push(errors, path, 'oneOf', 'Matches more than one allowed shape.');
    return;
  }
  const best = bestBranch(results);
  if (best) for (const error of best) push(errors, error.path, error.keyword, error.message);
  else push(errors, path, 'oneOf', 'Does not match any of the allowed shapes.');
}

/** Chooses the branch whose errors are deepest/fewest, which usually is the intended one. */
function bestBranch(results: SchemaError[][]): SchemaError[] | null {
  const candidates = results.filter(
    (r) => r.length > 0 && !r.every((e) => e.keyword === 'type' && e.path.length === 0),
  );
  if (!candidates.length) return null;
  return candidates.sort((a, b) => a.length - b.length)[0];
}

export function formatPath(path: SchemaPath): string {
  return path.reduce<string>(
    (acc, part) => (typeof part === 'number' ? `${acc}[${part}]` : acc ? `${acc}.${part}` : part),
    '',
  );
}
