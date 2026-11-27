import type { JsonType, SchemaNode } from '../../core/models/manifest';
import type { IconName } from '../ui/icon/icons';

/** Parameter kinds offered by the visual builder. Date/DateTime/Enum are string schemas. */
export type FieldKind =
  'string' | 'integer' | 'number' | 'boolean' | 'array' | 'object' | 'enum' | 'date' | 'datetime';

export interface FieldModel {
  uid: string;
  name: string;
  kind: FieldKind;
  required: boolean;
  title?: string;
  description?: string;
  /** string */
  minLength?: number | null;
  maxLength?: number | null;
  pattern?: string | null;
  format?: 'email' | 'uri' | 'uuid' | 'time' | null;
  /** integer / number */
  minimum?: number | null;
  maximum?: number | null;
  exclusiveMinimum?: number | null;
  exclusiveMaximum?: number | null;
  multipleOf?: number | null;
  /** enum */
  enumValues?: string[];
  enumType?: 'string' | 'integer';
  /** array */
  items?: FieldModel;
  minItems?: number | null;
  maxItems?: number | null;
  uniqueItems?: boolean;
  /** object */
  properties?: FieldModel[];
  additionalProperties?: boolean;
  defaultValue?: unknown;
  /** Keywords the builder doesn't edit (e.g. `examples`), preserved on round trips. */
  extra?: Record<string, unknown>;
}

export interface FieldKindInfo {
  kind: FieldKind;
  label: string;
  icon: IconName;
  hint: string;
}

export const FIELD_KINDS: FieldKindInfo[] = [
  { kind: 'string', label: 'String', icon: 'type', hint: 'Free text.' },
  { kind: 'integer', label: 'Integer', icon: 'hash', hint: 'Whole numbers such as IDs or counts.' },
  {
    kind: 'number',
    label: 'Number',
    icon: 'binary',
    hint: 'Decimals such as prices or measurements.',
  },
  { kind: 'boolean', label: 'Boolean', icon: 'toggle-left', hint: 'true / false.' },
  { kind: 'enum', label: 'Enum', icon: 'list-checks', hint: 'One value from a fixed list.' },
  {
    kind: 'date',
    label: 'Date',
    icon: 'calendar',
    hint: 'Calendar date, JSON Schema format "date" (2026-11-27).',
  },
  {
    kind: 'datetime',
    label: 'DateTime',
    icon: 'calendar-clock',
    hint: 'Timestamp, JSON Schema format "date-time" (RFC 3339).',
  },
  { kind: 'array', label: 'Array', icon: 'list', hint: 'A list of values of one type.' },
  { kind: 'object', label: 'Object', icon: 'braces', hint: 'Nested fields.' },
];

const MODELED_KEYS = new Set([
  'type',
  'title',
  'description',
  'format',
  'enum',
  'default',
  'minLength',
  'maxLength',
  'pattern',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'items',
  'minItems',
  'maxItems',
  'uniqueItems',
  'properties',
  'required',
  'additionalProperties',
]);

let uidCounter = 0;
export function fieldUid(): string {
  uidCounter += 1;
  return `f${Date.now().toString(36)}${uidCounter.toString(36)}`;
}

export function newField(kind: FieldKind = 'string', name = ''): FieldModel {
  const field: FieldModel = { uid: fieldUid(), name, kind, required: false };
  return withKindDefaults(field, kind);
}

/** Changes a field's kind, dropping keywords that don't apply to the new kind. */
export function changeKind(field: FieldModel, kind: FieldKind): FieldModel {
  const base: FieldModel = {
    uid: field.uid,
    name: field.name,
    kind,
    required: field.required,
    title: field.title,
    description: field.description,
    extra: field.extra,
  };
  return withKindDefaults(base, kind);
}

function withKindDefaults(field: FieldModel, kind: FieldKind): FieldModel {
  switch (kind) {
    case 'enum':
      return { ...field, enumValues: field.enumValues ?? [], enumType: field.enumType ?? 'string' };
    case 'array':
      return {
        ...field,
        items: field.items ?? { uid: fieldUid(), name: 'item', kind: 'string', required: false },
      };
    case 'object':
      return {
        ...field,
        properties: field.properties ?? [],
        additionalProperties: field.additionalProperties ?? false,
      };
    default:
      return field;
  }
}

function setIfPresent(target: Record<string, unknown>, key: string, value: unknown): void {
  if (
    value === undefined ||
    value === null ||
    value === '' ||
    (typeof value === 'number' && Number.isNaN(value))
  )
    return;
  target[key] = value;
}

export function fieldToSchema(field: FieldModel): SchemaNode {
  const out: Record<string, unknown> = { ...(field.extra ?? {}) };
  const type: JsonType =
    field.kind === 'enum'
      ? field.enumType === 'integer'
        ? 'integer'
        : 'string'
      : field.kind === 'date' || field.kind === 'datetime'
        ? 'string'
        : field.kind;
  out['type'] = type;
  setIfPresent(out, 'title', field.title?.trim());
  setIfPresent(out, 'description', field.description?.trim());
  switch (field.kind) {
    case 'string':
      setIfPresent(out, 'format', field.format);
      setIfPresent(out, 'minLength', field.minLength);
      setIfPresent(out, 'maxLength', field.maxLength);
      setIfPresent(out, 'pattern', field.pattern);
      break;
    case 'date':
      out['format'] = 'date';
      break;
    case 'datetime':
      out['format'] = 'date-time';
      break;
    case 'enum': {
      const values = (field.enumValues ?? []).map((v) => v.trim()).filter(Boolean);
      out['enum'] =
        field.enumType === 'integer'
          ? values.map(Number).filter((n) => Number.isInteger(n))
          : values;
      break;
    }
    case 'integer':
    case 'number':
      setIfPresent(out, 'minimum', field.minimum);
      setIfPresent(out, 'maximum', field.maximum);
      setIfPresent(out, 'exclusiveMinimum', field.exclusiveMinimum);
      setIfPresent(out, 'exclusiveMaximum', field.exclusiveMaximum);
      setIfPresent(out, 'multipleOf', field.multipleOf);
      break;
    case 'array':
      out['items'] = field.items ? fieldToSchema(field.items) : { type: 'string' };
      setIfPresent(out, 'minItems', field.minItems);
      setIfPresent(out, 'maxItems', field.maxItems);
      if (field.uniqueItems) out['uniqueItems'] = true;
      break;
    case 'object': {
      const nested = fieldsToObjectSchema(
        field.properties ?? [],
        field.additionalProperties ?? false,
      );
      out['properties'] = nested.properties;
      if (nested.required?.length) out['required'] = nested.required;
      out['additionalProperties'] = field.additionalProperties ?? false;
      break;
    }
  }
  if (field.defaultValue !== undefined && field.defaultValue !== '')
    out['default'] = field.defaultValue;
  return out as unknown as SchemaNode;
}

/** Builds the `type: object` schema used for tool `input` from a list of fields. */
export function fieldsToObjectSchema(
  fields: FieldModel[],
  additionalProperties = false,
): SchemaNode {
  const properties: Record<string, SchemaNode> = {};
  const required: string[] = [];
  for (const field of fields) {
    const name = field.name.trim();
    if (!name) continue;
    properties[name] = fieldToSchema(field);
    if (field.required) required.push(name);
  }
  const schema: SchemaNode = { type: 'object', properties };
  if (required.length) schema.required = required;
  schema.additionalProperties = additionalProperties;
  return schema;
}

export function schemaToField(
  name: string,
  schema: SchemaNode | undefined | null,
  required: boolean,
): FieldModel {
  const node = (schema ?? { type: 'string' }) as SchemaNode & Record<string, unknown>;
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node))
    if (!MODELED_KEYS.has(key) && value !== null && value !== undefined) extra[key] = value;
  const field: FieldModel = {
    uid: fieldUid(),
    name,
    required,
    kind: kindOf(node),
    title: node.title ?? undefined,
    description: node.description ?? undefined,
    defaultValue: node.default,
    extra: Object.keys(extra).length ? extra : undefined,
  };
  switch (field.kind) {
    case 'string':
      field.minLength = node.minLength ?? null;
      field.maxLength = node.maxLength ?? null;
      field.pattern = node.pattern ?? null;
      field.format =
        node.format === 'email' ||
        node.format === 'uri' ||
        node.format === 'uuid' ||
        node.format === 'time'
          ? node.format
          : null;
      break;
    case 'enum':
      field.enumValues = (node.enum ?? []).map(String);
      field.enumType = node.type === 'integer' || node.type === 'number' ? 'integer' : 'string';
      break;
    case 'integer':
    case 'number':
      field.minimum = node.minimum ?? null;
      field.maximum = node.maximum ?? null;
      field.exclusiveMinimum = node.exclusiveMinimum ?? null;
      field.exclusiveMaximum = node.exclusiveMaximum ?? null;
      field.multipleOf = node.multipleOf ?? null;
      break;
    case 'array':
      field.items = schemaToField('item', node.items ?? { type: 'string' }, false);
      field.minItems = node.minItems ?? null;
      field.maxItems = node.maxItems ?? null;
      field.uniqueItems = node.uniqueItems ?? false;
      break;
    case 'object':
      field.properties = schemaToFields(node);
      field.additionalProperties = node.additionalProperties ?? false;
      break;
  }
  return field;
}

/** Fields of an object schema (in declaration order). */
export function schemaToFields(schema: SchemaNode | null | undefined): FieldModel[] {
  if (!schema || schema.type !== 'object') return [];
  const required = new Set(schema.required ?? []);
  return Object.entries(schema.properties ?? {}).map(([name, child]) =>
    schemaToField(name, child, required.has(name)),
  );
}

export function kindOf(schema: Pick<SchemaNode, 'type' | 'format' | 'enum'>): FieldKind {
  if (schema.enum && schema.enum.length) return 'enum';
  if (schema.type === 'string' && schema.format === 'date') return 'date';
  if (schema.type === 'string' && schema.format === 'date-time') return 'datetime';
  return schema.type ?? 'string';
}

export function kindInfo(kind: FieldKind): FieldKindInfo {
  return FIELD_KINDS.find((k) => k.kind === kind) ?? FIELD_KINDS[0];
}

/** Short human type label, e.g. `string · date`, `array<integer>`. */
export function typeLabel(schema: SchemaNode | null | undefined): string {
  if (!schema) return 'any';
  const kind = kindOf(schema);
  if (kind === 'array') return `array<${typeLabel(schema.items ?? undefined)}>`;
  if (kind === 'enum') return `enum(${(schema.enum ?? []).length})`;
  if (kind === 'date') return 'date';
  if (kind === 'datetime') return 'date-time';
  return schema.format ? `${schema.type} · ${schema.format}` : schema.type;
}

export interface FieldIssue {
  uid: string;
  message: string;
}

const NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** Builder-level problems (duplicate/invalid names, empty enums, inverted ranges). */
export function validateFields(fields: FieldModel[]): FieldIssue[] {
  const issues: FieldIssue[] = [];
  const seen = new Map<string, string>();
  for (const field of fields) {
    const name = field.name.trim();
    if (!name) issues.push({ uid: field.uid, message: 'Give this parameter a name.' });
    else if (!NAME_RE.test(name))
      issues.push({
        uid: field.uid,
        message: 'Use letters, digits and underscores, starting with a letter.',
      });
    else if (seen.has(name)) issues.push({ uid: field.uid, message: `“${name}” is already used.` });
    else seen.set(name, field.uid);
    issues.push(...validateField(field));
  }
  return issues;
}

function validateField(field: FieldModel): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (field.kind === 'enum') {
    const values = (field.enumValues ?? []).map((v) => v.trim()).filter(Boolean);
    if (!values.length) issues.push({ uid: field.uid, message: 'Add at least one allowed value.' });
    if (new Set(values).size !== values.length)
      issues.push({ uid: field.uid, message: 'Allowed values must be unique.' });
    if (field.enumType === 'integer' && values.some((v) => !/^-?\d+$/.test(v))) {
      issues.push({ uid: field.uid, message: 'Integer enums only accept whole numbers.' });
    }
  }
  if (isNum(field.minimum) && isNum(field.maximum) && field.minimum > field.maximum) {
    issues.push({ uid: field.uid, message: 'Minimum is greater than maximum.' });
  }
  if (isNum(field.minLength) && isNum(field.maxLength) && field.minLength > field.maxLength) {
    issues.push({ uid: field.uid, message: 'Min length is greater than max length.' });
  }
  if (field.pattern) {
    try {
      new RegExp(field.pattern, 'u');
    } catch {
      issues.push({ uid: field.uid, message: 'Pattern is not a valid regular expression.' });
    }
  }
  if (field.kind === 'object') issues.push(...validateFields(field.properties ?? []));
  if (field.kind === 'array' && field.items) issues.push(...validateField(field.items));
  return issues;
}

function isNum(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
