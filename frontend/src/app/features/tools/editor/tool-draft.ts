import type {
  AccessPolicy,
  HandlerSpec,
  HandlerType,
  IntegrationType,
  Operation,
  SchemaNode,
  ToolAnnotationsSpec,
  ToolExample,
  ToolSpec,
  ToolTestCase,
} from '../../../core/models/manifest';
import { stableStringify } from '../../../core/util/json';
import {
  fieldsToObjectSchema,
  schemaToFields,
  validateFields,
  type FieldIssue,
  type FieldModel,
} from '../../../shared/schema/schema-fields';

export const TOOL_NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
export const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
export const SCOPE_PATTERN = /^[A-Za-z0-9_.:*-]{1,100}$/;

/** `none`: no output schema; `object`: edited with the visual builder; `json`: any other schema. */
export type OutputMode = 'none' | 'object' | 'json';

/**
 * Editable state of a tool; converted to and from the manifest `ToolSpec`. Object schemas are
 * kept as field lists so the visual builder never re-creates rows while the user types.
 */
export interface ToolDraft {
  name: string;
  title: string;
  description: string;
  operation: Operation;
  enabled: boolean;
  inputFields: FieldModel[];
  /** Root keywords of the input schema the builder does not model (kept verbatim). */
  inputExtras: Record<string, unknown>;
  outputMode: OutputMode;
  outputFields: FieldModel[];
  outputExtras: Record<string, unknown>;
  outputJson: SchemaNode | null;
  handler: HandlerSpec;
  timeoutSeconds: number | null;
  access: AccessPolicy;
  annotations: ToolAnnotationsSpec | null;
  dependsOn: string[];
  tags: string[];
  examples: ToolExample[];
  tests: ToolTestCase[];
  version: string;
}

export const HANDLER_TYPES: {
  type: HandlerType;
  label: string;
  description: string;
  integration: IntegrationType[] | null;
}[] = [
  {
    type: 'http',
    label: 'REST API call',
    description: 'Calls an endpoint of a REST integration.',
    integration: ['rest'],
  },
  {
    type: 'sql',
    label: 'SQL query',
    description: 'Runs a parameterised statement on PostgreSQL or MySQL.',
    integration: ['postgres', 'mysql'],
  },
  {
    type: 'mongo',
    label: 'MongoDB',
    description: 'Queries or updates a MongoDB collection.',
    integration: ['mongodb'],
  },
  {
    type: 'redis',
    label: 'Redis command',
    description: 'Reads or writes keys, hashes, lists and sets.',
    integration: ['redis'],
  },
  {
    type: 'filesystem',
    label: 'File system',
    description: 'Reads, writes or searches files below a root folder.',
    integration: ['filesystem'],
  },
  {
    type: 'llm',
    label: 'LLM call',
    description: 'Sends a templated prompt to a language model.',
    integration: ['llm'],
  },
  {
    type: 'static',
    label: 'Static value',
    description: 'Returns a fixed JSON value. Handy for prototypes.',
    integration: null,
  },
  {
    type: 'code',
    label: 'Custom code',
    description: 'Your own Python or TypeScript function body.',
    integration: null,
  },
];

export function defaultHandler(
  type: HandlerType,
  integration = '',
  language: 'python' | 'typescript' = 'python',
): HandlerSpec {
  switch (type) {
    case 'http':
      return { type, integration, method: 'GET', path: '/' };
    case 'sql':
      return { type, integration, statement: 'SELECT 1', mode: 'many', maxRows: 200 };
    case 'mongo':
      return { type, integration, collection: '', operation: 'find', filter: {}, limit: 50 };
    case 'redis':
      return { type, integration, command: 'get', key: '{key}' };
    case 'filesystem':
      return { type, integration, operation: 'read_text', path: '{path}' };
    case 'llm':
      return {
        type,
        integration,
        prompt: '',
        maxTokens: 1024,
        temperature: 0.2,
        responseFormat: 'text',
      };
    case 'static':
      return { type, value: { ok: true } };
    case 'code':
      return {
        type,
        language,
        status: 'scaffold',
        source:
          language === 'python'
            ? '# `args` holds the validated input. Return any JSON-serialisable value.\nreturn {"echo": args}\n'
            : '// `args` holds the validated input. Return any JSON-serialisable value.\nreturn { echo: args };\n',
      };
  }
}

export function emptyDraft(language: 'python' | 'typescript' = 'python'): ToolDraft {
  return {
    name: '',
    title: '',
    description: '',
    operation: 'read',
    enabled: true,
    inputFields: [],
    inputExtras: { additionalProperties: false },
    outputMode: 'none',
    outputFields: [],
    outputExtras: {},
    outputJson: null,
    handler: defaultHandler('static', '', language),
    timeoutSeconds: null,
    access: {},
    annotations: null,
    dependsOn: [],
    tags: [],
    examples: [],
    tests: [],
    version: '1.0.0',
  };
}

const OBJECT_MODELED = new Set(['type', 'properties', 'required']);

/** Splits an object schema into builder fields and the root keywords the builder doesn't model. */
export function splitObjectSchema(schema: SchemaNode): {
  fields: FieldModel[];
  extras: Record<string, unknown>;
} {
  const extras: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema))
    if (!OBJECT_MODELED.has(key) && value !== undefined) extras[key] = value;
  return { fields: schemaToFields(schema), extras };
}

export function joinObjectSchema(
  fields: FieldModel[],
  extras: Record<string, unknown>,
): SchemaNode {
  const built: SchemaNode = { ...fieldsToObjectSchema(fields) };
  delete built.additionalProperties;
  return { ...built, ...extras } as SchemaNode;
}

export function draftFromSpec(spec: ToolSpec): ToolDraft {
  const input = splitObjectSchema(spec.input ?? { type: 'object', properties: {} });
  const output = spec.output ?? null;
  const outputObject = output?.type === 'object' ? splitObjectSchema(output) : null;
  return {
    name: spec.name,
    title: spec.title ?? '',
    description: spec.description,
    operation: spec.operation ?? 'read',
    enabled: spec.enabled ?? true,
    inputFields: input.fields,
    inputExtras: input.extras,
    outputMode: !output ? 'none' : outputObject ? 'object' : 'json',
    outputFields: outputObject?.fields ?? [],
    outputExtras: outputObject?.extras ?? {},
    outputJson: output && !outputObject ? output : null,
    handler: structuredClone(spec.handler),
    timeoutSeconds: spec.timeoutSeconds ?? null,
    access: { ...(spec.access ?? {}) },
    annotations: spec.annotations ?? null,
    dependsOn: [...(spec.dependsOn ?? [])],
    tags: [...(spec.tags ?? [])],
    examples: structuredClone(spec.examples ?? []),
    tests: structuredClone(spec.tests ?? []),
    version: spec.version ?? '1.0.0',
  };
}

export function inputSchemaOf(draft: Pick<ToolDraft, 'inputFields' | 'inputExtras'>): SchemaNode {
  return joinObjectSchema(draft.inputFields, draft.inputExtras);
}

export function outputSchemaOf(
  draft: Pick<ToolDraft, 'outputMode' | 'outputFields' | 'outputExtras' | 'outputJson'>,
): SchemaNode | null {
  switch (draft.outputMode) {
    case 'none':
      return null;
    case 'object':
      return joinObjectSchema(draft.outputFields, draft.outputExtras);
    case 'json':
      return draft.outputJson;
  }
}

/** Builds the `ToolSpec` sent to the API. Empty optional sections are omitted. */
export function specFromDraft(draft: ToolDraft): ToolSpec {
  const spec: ToolSpec = {
    name: draft.name.trim(),
    description: draft.description.trim(),
    enabled: draft.enabled,
    operation: draft.operation,
    input: inputSchemaOf(draft),
    output: outputSchemaOf(draft),
    handler: draft.handler,
    version: draft.version.trim() || '1.0.0',
  };
  const title = draft.title.trim();
  if (title) spec.title = title;
  if (draft.timeoutSeconds !== null) spec.timeoutSeconds = draft.timeoutSeconds;
  const scopes = (draft.access.scopes ?? []).map((s) => s.trim()).filter(Boolean);
  if (scopes.length || draft.access.required === false) {
    spec.access = {
      ...(draft.access.required === false ? { required: false } : {}),
      ...(scopes.length ? { scopes } : {}),
    };
  }
  if (
    draft.annotations &&
    Object.values(draft.annotations).some((v) => v !== null && v !== undefined)
  )
    spec.annotations = draft.annotations;
  if (draft.dependsOn.length) spec.dependsOn = draft.dependsOn;
  if (draft.tags.length) spec.tags = draft.tags;
  if (draft.examples.length) spec.examples = draft.examples;
  if (draft.tests.length) spec.tests = draft.tests;
  return spec;
}

export type DraftErrors = Partial<
  Record<
    | 'name'
    | 'title'
    | 'description'
    | 'version'
    | 'timeoutSeconds'
    | 'handler'
    | 'input'
    | 'output'
    | 'tests',
    string
  >
>;

export interface DraftValidation {
  errors: DraftErrors;
  inputIssues: FieldIssue[];
  outputIssues: FieldIssue[];
}

export function validateDraft(
  draft: ToolDraft,
  takenNames: readonly string[] = [],
): DraftValidation {
  const errors: DraftErrors = {};
  const name = draft.name.trim();
  if (!name) errors.name = 'A tool name is required.';
  else if (!TOOL_NAME_PATTERN.test(name))
    errors.name = 'Use lowercase letters, digits and underscores, starting with a letter (max 64).';
  else if (takenNames.includes(name))
    errors.name = 'Another tool in this project already uses this name.';
  if (draft.title.trim().length > 120) errors.title = 'Keep the title under 120 characters.';
  if (!draft.description.trim())
    errors.description =
      'Describe what the tool does — AI clients read this to decide when to call it.';
  else if (draft.description.length > 4000)
    errors.description = 'Keep the description under 4,000 characters.';
  if (draft.version.trim() && !SEMVER_PATTERN.test(draft.version.trim()))
    errors.version = 'Use semantic versioning, e.g. 1.0.0.';
  if (
    draft.timeoutSeconds !== null &&
    (!Number.isFinite(draft.timeoutSeconds) ||
      draft.timeoutSeconds <= 0 ||
      draft.timeoutSeconds > 600)
  ) {
    errors.timeoutSeconds = 'Timeout must be more than 0 and at most 600 seconds.';
  }
  const handlerError = validateHandler(draft.handler);
  if (handlerError) errors.handler = handlerError;
  const inputIssues = validateFields(draft.inputFields);
  if (inputIssues.length)
    errors.input =
      inputIssues.length === 1
        ? inputIssues[0].message
        : `${inputIssues.length} parameters need attention.`;
  const outputIssues = draft.outputMode === 'object' ? validateFields(draft.outputFields) : [];
  if (outputIssues.length)
    errors.output =
      outputIssues.length === 1
        ? outputIssues[0].message
        : `${outputIssues.length} output fields need attention.`;
  if (draft.outputMode === 'json' && !draft.outputJson)
    errors.output = 'Enter an output schema or choose “No output schema”.';
  const testNames = draft.tests.map((t) => t.name.trim());
  if (testNames.some((n) => !TOOL_NAME_PATTERN.test(n)))
    errors.tests = 'Test names use lowercase letters, digits and underscores.';
  else if (new Set(testNames).size !== testNames.length)
    errors.tests = 'Test names must be unique.';
  return { errors, inputIssues, outputIssues };
}

export function validateHandler(handler: HandlerSpec): string | null {
  if ('integration' in handler && !handler.integration)
    return 'Choose the integration this handler uses.';
  switch (handler.type) {
    case 'sql':
      return handler.statement.trim() ? null : 'Enter the SQL statement to run.';
    case 'mongo':
      return handler.collection.trim() ? null : 'Enter the collection name.';
    case 'llm':
      return handler.prompt.trim() ? null : 'Enter the prompt template.';
    case 'code':
      return handler.source.trim() ? null : 'Enter the function body.';
    default:
      return null;
  }
}

/** Whether a change resets the approval of an approved write tool (mirrors the backend rule). */
export function resetsApproval(before: ToolSpec, after: ToolSpec): boolean {
  return (
    (before.operation ?? 'read') !== (after.operation ?? 'read') ||
    stableStringify(before.input ?? null) !== stableStringify(after.input ?? null) ||
    stableStringify(before.handler) !== stableStringify(after.handler) ||
    stableStringify(before.access ?? {}) !== stableStringify(after.access ?? {})
  );
}

/** Placeholders referenced by a handler (`{name}` templates and `:name` SQL binds). */
export function handlerPlaceholders(handler: HandlerSpec): string[] {
  const found = new Set<string>();
  const collect = (text: string | null | undefined, pattern: RegExp) => {
    if (!text) return;
    for (const match of text.matchAll(pattern)) found.add(match[1]);
  };
  const braces = /\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g;
  switch (handler.type) {
    case 'http':
      collect(handler.path, braces);
      for (const v of Object.values(handler.query ?? {})) collect(v, braces);
      for (const v of Object.values(handler.headers ?? {})) collect(v, braces);
      if (typeof handler.body === 'string') collect(handler.body, braces);
      else if (handler.body) collect(JSON.stringify(handler.body), braces);
      break;
    case 'sql':
      collect(stripSqlLiterals(handler.statement), /(?<![:\w]):([a-zA-Z_][a-zA-Z0-9_]*)/g);
      break;
    case 'redis':
      collect(handler.key, braces);
      collect(handler.field, braces);
      collect(handler.value, braces);
      break;
    case 'filesystem':
      collect(handler.path, braces);
      collect(handler.content, braces);
      collect(handler.query, braces);
      break;
    case 'llm':
      collect(handler.system, braces);
      collect(handler.prompt, braces);
      break;
    case 'mongo':
      collect(
        JSON.stringify([
          handler.filter ?? {},
          handler.document ?? null,
          handler.update ?? null,
          handler.pipeline ?? null,
          handler.limit ?? null,
        ]),
        braces,
      );
      break;
    default:
      break;
  }
  return [...found];
}

/** Removes quoted strings and comments so `'12:30'` or `-- note: x` aren't read as binds. */
function stripSqlLiterals(sql: string): string {
  return sql
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
}
