import {
  formatPath,
  resolveRef,
  validateSchema,
  type JsonSchema,
  type JsonSchemaObject,
  type SchemaError,
  type SchemaPath,
} from './validator';

/** Field widget chosen for a schema node by the generated form. */
export type WidgetKind =
  | 'text'
  | 'textarea'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'enum'
  | 'date'
  | 'datetime'
  | 'time'
  | 'array'
  | 'object'
  | 'json';

export function asSchemaObject(schema: JsonSchema | null | undefined): JsonSchemaObject {
  return typeof schema === 'object' && schema !== null ? schema : {};
}

/**
 * Resolves local `$ref`s and collapses `anyOf: [X, {type: null}]` (how pydantic/FastMCP
 * express optional fields) so the form can render `X` directly.
 */
export function normalizeSchema(
  schema: JsonSchema | null | undefined,
  root: JsonSchema | null | undefined,
  depth = 0,
): JsonSchemaObject {
  let node = asSchemaObject(schema);
  if (depth > 16) return node;
  if (node.$ref && root) {
    const { $ref, ...rest } = node;
    const target = asSchemaObject(resolveRef(root, $ref));
    node = { ...normalizeSchema(target, root, depth + 1), ...rest };
  }
  const union = node.anyOf ?? node.oneOf;
  if (union && !node.type) {
    const branches = union.filter((b) => !(typeof b === 'object' && b.type === 'null'));
    if (branches.length === 1) {
      const { anyOf: _anyOf, oneOf: _oneOf, ...rest } = node;
      node = { ...normalizeSchema(branches[0], root, depth + 1), ...rest };
    }
  }
  return node;
}

export function primaryType(schema: JsonSchemaObject): string | undefined {
  const type = schema.type;
  if (Array.isArray(type)) return type.find((t) => t !== 'null');
  if (type) return type;
  if (schema.properties) return 'object';
  if (schema.items) return 'array';
  if (schema.enum?.length) return typeof schema.enum[0] === 'number' ? 'number' : 'string';
  return undefined;
}

export function widgetFor(schema: JsonSchemaObject): WidgetKind {
  const type = primaryType(schema);
  if (schema.enum?.length) return 'enum';
  switch (type) {
    case 'string':
      if (schema.format === 'date') return 'date';
      if (schema.format === 'date-time') return 'datetime';
      if (schema.format === 'time') return 'time';
      return (schema.maxLength ?? 0) > 300 ? 'textarea' : 'text';
    case 'integer':
      return 'integer';
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'array':
      return 'array';
    case 'object':
      return schema.properties ? 'object' : 'json';
    default:
      return 'json';
  }
}

export function getIn(value: unknown, path: SchemaPath): unknown {
  let node = value;
  for (const segment of path) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string | number, unknown>)[segment];
  }
  return node;
}

/** Immutable set; `undefined` removes object keys. Missing containers are created. */
export function setIn<T>(root: T, path: SchemaPath, value: unknown): T {
  if (path.length === 0) return value as T;
  const [head, ...rest] = path;
  const container: Record<string | number, unknown> | unknown[] = Array.isArray(root)
    ? [...root]
    : root !== null && typeof root === 'object'
      ? { ...(root as Record<string, unknown>) }
      : typeof head === 'number'
        ? []
        : {};
  const current = (container as Record<string | number, unknown>)[head];
  const next = setIn(current, rest, value);
  if (next === undefined && !Array.isArray(container))
    delete (container as Record<string | number, unknown>)[head];
  else (container as Record<string | number, unknown>)[head] = next;
  return container as T;
}

export function removeAt<T>(root: T, path: SchemaPath, index: number): T {
  const list = getIn(root, path);
  if (!Array.isArray(list)) return root;
  return setIn(
    root,
    path,
    list.filter((_, i) => i !== index),
  );
}

/** Defaults declared in the schema, plus empty containers for required objects. */
export function initialValue(schema: JsonSchema | null | undefined): Record<string, unknown> {
  const value = initialFor(normalizeSchema(schema, schema), true, schema);
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function initialFor(
  schema: JsonSchemaObject,
  required: boolean,
  root: JsonSchema | null | undefined,
  depth = 0,
): unknown {
  if (schema.default !== undefined) return structuredClone(schema.default);
  const type = primaryType(schema);
  if (type === 'object' && schema.properties && depth < 8) {
    const out: Record<string, unknown> = {};
    const req = new Set(schema.required ?? []);
    for (const [key, child] of Object.entries(schema.properties)) {
      const childValue = initialFor(normalizeSchema(child, root), req.has(key), root, depth + 1);
      if (childValue !== undefined) out[key] = childValue;
    }
    return required || Object.keys(out).length ? out : undefined;
  }
  if (type === 'array' && required) return [];
  if (type === 'boolean' && required) return false;
  return undefined;
}

/** Plausible sample arguments for "Fill with example" buttons. */
export function exampleValue(
  schema: JsonSchema | null | undefined,
  depth = 0,
  root: JsonSchema | null | undefined = schema,
): unknown {
  const node = normalizeSchema(schema, root);
  if (node.default !== undefined) return structuredClone(node.default);
  if (Array.isArray(node.examples) && node.examples.length)
    return structuredClone(node.examples[0]);
  if (node.enum?.length) return node.enum[0];
  if (node.const !== undefined) return node.const;
  const type = primaryType(node);
  switch (type) {
    case 'string': {
      if (node.format === 'date') return new Date().toISOString().slice(0, 10);
      if (node.format === 'date-time') return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
      if (node.format === 'time') return '09:30:00';
      if (node.format === 'email') return 'ada@example.com';
      if (node.format === 'uri') return 'https://example.com';
      if (node.format === 'uuid') return '7d2b8b39-1c33-4d0a-9a46-3c0f3b8f6a10';
      const text = 'example';
      return node.minLength && node.minLength > text.length
        ? text.padEnd(node.minLength, 'x')
        : text.slice(0, node.maxLength ?? text.length);
    }
    case 'integer': {
      const min =
        node.minimum ??
        (node.exclusiveMinimum !== undefined ? Math.floor(node.exclusiveMinimum) + 1 : 1);
      return node.maximum !== undefined ? Math.min(min, node.maximum) : min;
    }
    case 'number': {
      const min =
        node.minimum ?? (node.exclusiveMinimum !== undefined ? node.exclusiveMinimum + 1 : 1.5);
      return node.maximum !== undefined ? Math.min(min, node.maximum) : min;
    }
    case 'boolean':
      return true;
    case 'array':
      return depth > 3 ? [] : [exampleValue(node.items, depth + 1, root)];
    case 'object': {
      if (depth > 4) return {};
      const out: Record<string, unknown> = {};
      const required = new Set(node.required ?? []);
      for (const [key, child] of Object.entries(node.properties ?? {})) {
        if (depth === 0 || required.has(key)) out[key] = exampleValue(child, depth + 1, root);
      }
      return out;
    }
    default:
      return null;
  }
}

/** Drops undefined values and empty strings so the payload only carries what was entered. */
export function cleanValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cleanValue).filter((v) => v !== undefined);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      const cleaned = cleanValue(child);
      if (cleaned !== undefined) out[key] = cleaned;
    }
    return out;
  }
  if (value === '' || value === undefined) return undefined;
  return value;
}

export function validateForm(schema: JsonSchema, value: unknown): SchemaError[] {
  return validateSchema(schema, cleanValue(value) ?? {});
}

export function errorsByPath(errors: SchemaError[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const error of errors) {
    const key = formatPath(error.path);
    if (!map.has(key)) map.set(key, error.message);
  }
  return map;
}

/** `2026-11-27T10:30:00Z` → `2026-11-27T10:30` in local time for `<input type="datetime-local">`. */
export function isoToLocalInput(iso: unknown): string {
  if (typeof iso !== 'string' || !iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function localInputToIso(local: string): string | undefined {
  if (!local) return undefined;
  const date = new Date(local);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function parseNumberInput(
  text: string,
  integer: boolean,
): { value: number | undefined; error: string | null } {
  const trimmed = text.trim();
  if (!trimmed) return { value: undefined, error: null };
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return { value: undefined, error: 'Enter a number.' };
  if (integer && !Number.isInteger(value))
    return { value: undefined, error: 'Enter a whole number.' };
  return { value, error: null };
}
