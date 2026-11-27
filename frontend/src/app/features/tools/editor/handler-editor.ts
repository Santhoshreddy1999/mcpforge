import { Component, computed, input, model } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Integration } from '../../../core/models/api';
import type {
  CodeHandler,
  FilesystemHandler,
  FilesystemOperation,
  FilesystemWriteMode,
  HandlerSpec,
  HandlerType,
  HttpHandler,
  HttpMethod,
  LlmHandler,
  MongoHandler,
  MongoOperation,
  Operation,
  RedisCommand,
  RedisHandler,
  SqlHandler,
  SqlMode,
  StaticHandler,
} from '../../../core/models/manifest';
import { CodeEditorComponent } from '../../../shared/editor/code-editor';
import { ButtonComponent } from '../../../shared/ui/button';
import { CalloutComponent } from '../../../shared/ui/card';
import { FieldLabelComponent } from '../../../shared/ui/form/field';
import { InputComponent } from '../../../shared/ui/form/input';
import { JsonFieldComponent } from '../../../shared/ui/form/json-field';
import { KeyValueEditorComponent } from '../../../shared/ui/form/key-value-editor';
import { SelectComponent, type SelectOption } from '../../../shared/ui/form/select';
import { TextareaComponent } from '../../../shared/ui/form/textarea';
import { IconComponent } from '../../../shared/ui/icon/icon';
import type { IconName } from '../../../shared/ui/icon/icons';
import { defaultHandler, HANDLER_TYPES, handlerPlaceholders, validateHandler } from './tool-draft';

const HANDLER_ICONS: Record<HandlerType, IconName> = {
  http: 'globe',
  sql: 'database',
  mongo: 'boxes',
  redis: 'layers',
  filesystem: 'folder-open',
  llm: 'brain',
  static: 'braces',
  code: 'code',
};

const SQL_MODES: SelectOption<SqlMode>[] = [
  { value: 'many', label: 'Rows — return a list of rows' },
  { value: 'one', label: 'One row — return the first row or null' },
  { value: 'scalar', label: 'Scalar — return the first column of the first row' },
  { value: 'execute', label: 'Execute — return the affected row count' },
];
const METHODS: SelectOption<HttpMethod>[] = (
  ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
).map((m) => ({ value: m, label: m }));
const MONGO_OPS: SelectOption<MongoOperation>[] = (
  ['find', 'find_one', 'count', 'aggregate', 'insert_one', 'update_one', 'delete_one'] as const
).map((o) => ({
  value: o,
  label: o,
}));
const REDIS_COMMANDS: SelectOption<RedisCommand>[] = (
  [
    'get',
    'set',
    'delete',
    'exists',
    'incr',
    'expire',
    'ttl',
    'hget',
    'hset',
    'hgetall',
    'hdel',
    'lpush',
    'lrange',
    'sadd',
    'smembers',
    'scan',
  ] as const
).map((c) => ({ value: c, label: c.toUpperCase() }));
const FS_OPS: SelectOption<FilesystemOperation>[] = [
  { value: 'read_text', label: 'Read a text file' },
  { value: 'write_text', label: 'Write a text file' },
  { value: 'append_text', label: 'Append to a text file' },
  { value: 'list_dir', label: 'List a directory' },
  { value: 'stat', label: 'File information' },
  { value: 'search', label: 'Search file names and contents' },
  { value: 'delete', label: 'Delete a file' },
];
const FS_WRITE_MODES: SelectOption<FilesystemWriteMode>[] = [
  { value: 'upsert', label: 'Create or overwrite the file' },
  { value: 'create', label: 'Create only — fail if the file exists' },
  { value: 'replace', label: 'Overwrite only — fail if the file is missing' },
];
const FS_APPEND_MODES: SelectOption<FilesystemWriteMode>[] = [
  { value: 'upsert', label: 'Append, creating the file if needed' },
  { value: 'replace', label: 'Append only to an existing file' },
];

const WRITE_SQL =
  /^\s*(?:with\b[\s\S]*?\)\s*)?(insert|update|delete|merge|upsert|replace|create|alter|drop|truncate|grant|revoke)\b/i;
const WRITE_MONGO = new Set<MongoOperation>(['insert_one', 'update_one', 'delete_one']);
const WRITE_REDIS = new Set<RedisCommand>([
  'set',
  'delete',
  'incr',
  'expire',
  'hset',
  'hdel',
  'lpush',
  'sadd',
]);
const WRITE_FS = new Set<FilesystemOperation>(['write_text', 'append_text', 'delete']);

function asNumber(text: string): number | undefined {
  if (!text.trim()) return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

/** Type-specific configuration of a tool handler. */
@Component({
  selector: 'mf-handler-editor',
  imports: [
    RouterLink,
    CodeEditorComponent,
    ButtonComponent,
    CalloutComponent,
    FieldLabelComponent,
    InputComponent,
    JsonFieldComponent,
    KeyValueEditorComponent,
    SelectComponent,
    TextareaComponent,
    IconComponent,
  ],
  host: { class: 'block space-y-5' },
  template: `
    <fieldset>
      <legend class="mf-label">Handler type</legend>
      <div
        class="grid grid-cols-2 gap-2 sm:grid-cols-4"
        role="radiogroup"
        aria-label="Handler type"
      >
        @for (t of types; track t.type) {
          <button
            type="button"
            role="radio"
            [attr.aria-checked]="handler().type === t.type"
            class="flex flex-col items-start gap-1 rounded-md border p-2.5 text-left transition-colors duration-150"
            [class]="
              handler().type === t.type
                ? 'border-accent bg-accent/8 ring-1 ring-accent/30'
                : 'border-line bg-surface hover:border-line-strong'
            "
            [disabled]="readonly()"
            (click)="selectType(t.type)"
            [attr.data-testid]="'handler-' + t.type"
          >
            <span class="flex items-center gap-1.5 text-[13px] font-medium text-fg"
              ><mf-icon [name]="icons[t.type]" class="size-3.5 text-accent-text" />{{
                t.label
              }}</span
            >
            <span class="text-2xs leading-snug text-fg-muted">{{ t.description }}</span>
          </button>
        }
      </div>
    </fieldset>

    @if (needsIntegration()) {
      @if (compatible().length) {
        <mf-select
          label="Integration"
          [options]="integrationOptions()"
          [value]="integrationKey()"
          (valueChange)="patch({ integration: $event })"
          [error]="!integrationKey() ? 'Choose the integration this handler uses.' : null"
          [hint]="integrationHint()"
          data-testid="handler-integration"
        />
      } @else {
        <mf-callout tone="warning" title="No compatible integration yet">
          A {{ typeLabel() }} handler needs a {{ compatibleTypes() }} integration. Add one first —
          its connection details and credentials live there, not in the tool.
          <div class="mt-2">
            <a
              mfButton
              size="sm"
              icon="plug"
              [routerLink]="['/projects', projectId(), 'builder', 'integrations']"
              >Add integration</a
            >
          </div>
        </mf-callout>
      }
    }

    @if (http(); as h) {
      <div class="grid gap-3 sm:grid-cols-[140px_minmax(0,1fr)]">
        <mf-select
          label="Method"
          [options]="methods"
          [value]="h.method ?? 'GET'"
          (valueChange)="patch({ method: $event || 'GET' })"
        />
        <mf-input
          label="Path"
          [mono]="true"
          [value]="h.path ?? '/'"
          (valueChange)="patch({ path: $event })"
          placeholder="/repos/{owner}/{repo}/issues"
          hint="Relative to the integration’s base URL. Use {param} to insert input parameters."
        />
      </div>
      <mf-key-value-editor
        label="Query parameters"
        [optional]="true"
        [value]="h.query ?? {}"
        (valueChange)="patch({ query: emptyToUndefined($event) })"
        keyPlaceholder="state"
        valuePlaceholder="{state}"
        addLabel="Add query parameter"
        emptyText="No query parameters."
      />
      <mf-key-value-editor
        label="Headers"
        [optional]="true"
        [value]="h.headers ?? {}"
        (valueChange)="patch({ headers: emptyToUndefined($event) })"
        keyPlaceholder="Accept"
        valuePlaceholder="application/json"
        addLabel="Add header"
        emptyText="Authentication headers are added by the integration."
      />
      @if (h.method && h.method !== 'GET' && h.method !== 'DELETE') {
        <div class="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
          <mf-json-field
            label="Body"
            [optional]="true"
            [rows]="6"
            [value]="h.body ?? null"
            (valueChange)="patch({ body: $event })"
            placeholder='{ "title": "{title}" }'
            hint="JSON template; string values may contain {param} placeholders."
          />
          <mf-select
            label="Body encoding"
            [options]="bodyModes"
            [value]="h.bodyMode ?? 'json'"
            (valueChange)="patch({ bodyMode: $event || 'json' })"
          />
        </div>
      }
      <mf-input
        label="Response path"
        [optional]="true"
        [mono]="true"
        [value]="h.responsePath ?? ''"
        (valueChange)="patch({ responsePath: $event || null })"
        placeholder="data.items"
        hint="Dot path into the JSON response to return instead of the whole body."
      />
      <mf-key-value-editor
        label="Error messages"
        [optional]="true"
        [value]="h.errorMessages ?? {}"
        (valueChange)="patch({ errorMessages: emptyToUndefined($event) })"
        keyLabel="Status"
        valueLabel="Message"
        keyPlaceholder="404"
        valuePlaceholder="No issue with that number exists."
        addLabel="Add error message"
        emptyText="Upstream errors are reported with their status code."
      />
    }

    @if (sql(); as h) {
      <div class="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
        <mf-select
          label="Result"
          [options]="sqlModes"
          [value]="h.mode ?? 'many'"
          (valueChange)="patch({ mode: $event || 'many' })"
        />
        <mf-input
          label="Max rows"
          type="number"
          [min]="1"
          [max]="10000"
          [value]="String(h.maxRows ?? 200)"
          (valueChange)="patch({ maxRows: asNumber($event) })"
        />
      </div>
      <div>
        <mf-field-label>Statement</mf-field-label>
        <mf-code-editor
          language="sql"
          [height]="220"
          [value]="h.statement"
          (valueChange)="patch({ statement: $event })"
          ariaLabel="SQL statement"
          [path]="'handler-' + uid + '.sql'"
        />
        <p class="mf-hint">
          Bind input parameters with <code class="font-mono text-fg">:name</code> — values are
          always sent as bound parameters, never concatenated into SQL.
        </p>
      </div>
    }

    @if (mongo(); as h) {
      <div class="grid gap-3 sm:grid-cols-2">
        <mf-input
          label="Collection"
          [mono]="true"
          [value]="h.collection"
          (valueChange)="patch({ collection: $event })"
          placeholder="orders"
          [required]="true"
        />
        <mf-select
          label="Operation"
          [options]="mongoOps"
          [value]="h.operation ?? 'find'"
          (valueChange)="patch({ operation: $event || 'find' })"
        />
      </div>
      @switch (h.operation ?? 'find') {
        @case ('aggregate') {
          <mf-json-field
            label="Pipeline"
            expect="array"
            [rows]="7"
            [value]="h.pipeline ?? []"
            (valueChange)="patch({ pipeline: $any($event) })"
            placeholder='[{ "$match": { "status": "{status}" } }]'
          />
        }
        @case ('insert_one') {
          <mf-json-field
            label="Document"
            expect="object"
            [rows]="6"
            [value]="h.document ?? {}"
            (valueChange)="patch({ document: $any($event) })"
            placeholder='{ "name": "{name}" }'
          />
        }
        @default {
          <mf-json-field
            label="Filter"
            expect="object"
            [rows]="4"
            [value]="h.filter ?? {}"
            (valueChange)="patch({ filter: $any($event) ?? {} })"
            placeholder='{ "customerId": "{customer_id}" }'
            hint='Use "{param}" string values to insert input parameters.'
          />
          @if (h.operation === 'update_one') {
            <mf-json-field
              label="Update"
              expect="object"
              [rows]="4"
              [value]="h.update ?? {}"
              (valueChange)="patch({ update: $any($event) })"
              placeholder='{ "$set": { "status": "{status}" } }'
            />
          }
          @if (!h.operation || h.operation === 'find' || h.operation === 'find_one') {
            <div class="grid gap-3 sm:grid-cols-2">
              <mf-json-field
                label="Projection"
                [optional]="true"
                expect="object"
                [rows]="3"
                [value]="h.projection ?? null"
                (valueChange)="patch({ projection: $any($event) })"
                placeholder='{ "name": 1, "_id": 0 }'
              />
              <mf-json-field
                label="Sort"
                [optional]="true"
                expect="object"
                [rows]="3"
                [value]="h.sort ?? null"
                (valueChange)="patch({ sort: $any($event) })"
                placeholder='{ "createdAt": -1 }'
              />
            </div>
          }
          @if (!h.operation || h.operation === 'find') {
            <mf-input
              label="Limit"
              [mono]="true"
              [value]="h.limit === null || h.limit === undefined ? '' : String(h.limit)"
              (valueChange)="patch({ limit: limitValue($event) })"
              hint="A number, or {param} to let the caller choose."
            />
          }
        }
      }
    }

    @if (redis(); as h) {
      <div class="grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)]">
        <mf-select
          label="Command"
          [options]="redisCommands"
          [value]="h.command ?? 'get'"
          (valueChange)="patch({ command: $event || 'get' })"
        />
        <mf-input
          label="Key"
          [mono]="true"
          [value]="h.key ?? '{key}'"
          (valueChange)="patch({ key: $event })"
          placeholder="session:{session_id}"
        />
      </div>
      @if (h.command === 'hget' || h.command === 'hset' || h.command === 'hdel') {
        <mf-input
          label="Field"
          [mono]="true"
          [value]="h.field ?? ''"
          (valueChange)="patch({ field: $event || null })"
          placeholder="{field}"
        />
      }
      @if (
        h.command === 'set' || h.command === 'hset' || h.command === 'lpush' || h.command === 'sadd'
      ) {
        <mf-input
          label="Value"
          [mono]="true"
          [value]="h.value ?? ''"
          (valueChange)="patch({ value: $event || null })"
          placeholder="{value}"
        />
      }
      @if (h.command === 'set' || h.command === 'expire') {
        <mf-input
          label="TTL (seconds)"
          type="number"
          [min]="1"
          [optional]="h.command === 'set'"
          [value]="h.ttlSeconds ? String(h.ttlSeconds) : ''"
          (valueChange)="patch({ ttlSeconds: asNumber($event) ?? null })"
        />
      }
      @if (h.command === 'lrange') {
        <div class="grid grid-cols-2 gap-3">
          <mf-input
            label="Start"
            type="number"
            [value]="String(h.start ?? 0)"
            (valueChange)="patch({ start: asNumber($event) })"
          />
          <mf-input
            label="Stop"
            type="number"
            [value]="String(h.stop ?? -1)"
            (valueChange)="patch({ stop: asNumber($event) })"
            hint="-1 means the end of the list."
          />
        </div>
      }
      @if (h.command === 'scan') {
        <mf-input
          label="Max keys"
          type="number"
          [min]="1"
          [max]="10000"
          [value]="String(h.count ?? 100)"
          (valueChange)="patch({ count: asNumber($event) })"
          hint="The key acts as a match pattern, e.g. session:*."
        />
      }
    }

    @if (fs(); as h) {
      <div class="grid gap-3 sm:grid-cols-2">
        <mf-select
          label="Operation"
          [options]="fsOps"
          [value]="h.operation ?? 'read_text'"
          (valueChange)="setFsOperation($event)"
        />
        <mf-input
          label="Path"
          [mono]="true"
          [value]="h.path ?? '{path}'"
          (valueChange)="patch({ path: $event })"
          hint="Relative to the integration root; paths outside it are rejected."
        />
      </div>
      @if (h.operation === 'write_text' || h.operation === 'append_text') {
        <mf-select
          label="Write mode"
          [options]="h.operation === 'append_text' ? fsAppendModes : fsWriteModes"
          [value]="h.writeMode ?? 'upsert'"
          (valueChange)="patch({ writeMode: $event && $event !== 'upsert' ? $event : undefined })"
          hint="Tools that add new files should use create only, so they can never overwrite an existing file."
        />
        <mf-textarea
          label="Content"
          [mono]="true"
          [rows]="4"
          [value]="h.content ?? ''"
          (valueChange)="patch({ content: $event || null })"
          placeholder="{content}"
        />
      }
      @if (h.operation === 'search') {
        <mf-input
          label="Search text"
          [mono]="true"
          [value]="h.query ?? ''"
          (valueChange)="patch({ query: $event || null })"
          placeholder="{query}"
        />
      }
      @if (h.operation === 'search' || h.operation === 'list_dir') {
        <mf-input
          label="Max results"
          type="number"
          [min]="1"
          [max]="5000"
          [value]="String(h.maxResults ?? 200)"
          (valueChange)="patch({ maxResults: asNumber($event) })"
        />
      }
    }

    @if (llm(); as h) {
      <mf-textarea
        label="System prompt"
        [optional]="true"
        [rows]="3"
        [value]="h.system ?? ''"
        (valueChange)="patch({ system: $event || null })"
        placeholder="You are a concise assistant that summarises support tickets."
      />
      <mf-textarea
        label="Prompt template"
        [required]="true"
        [rows]="5"
        [mono]="true"
        [value]="h.prompt"
        (valueChange)="patch({ prompt: $event })"
        placeholder="Summarise this ticket in three bullet points: {ticket_text}"
        hint="Use {param} to insert input parameters."
      />
      <div class="grid gap-3 sm:grid-cols-3">
        <mf-input
          label="Max tokens"
          type="number"
          [min]="1"
          [max]="64000"
          [value]="String(h.maxTokens ?? 1024)"
          (valueChange)="patch({ maxTokens: asNumber($event) })"
        />
        <mf-input
          label="Temperature"
          type="number"
          [min]="0"
          [max]="2"
          [step]="0.1"
          [value]="String(h.temperature ?? 0.2)"
          (valueChange)="patch({ temperature: asNumber($event) })"
        />
        <mf-select
          label="Response format"
          [options]="responseFormats"
          [value]="h.responseFormat ?? 'text'"
          (valueChange)="patch({ responseFormat: $event || 'text' })"
        />
      </div>
    }

    @if (staticHandler(); as h) {
      <mf-json-field
        label="Value returned"
        [rows]="8"
        [value]="h.value ?? null"
        (valueChange)="patch({ value: $event })"
        placeholder='{ "status": "ok" }'
        hint="Returned verbatim on every call. Useful for prototypes and fixtures."
      />
    }

    @if (code(); as h) {
      <div class="grid gap-3 sm:grid-cols-2">
        <mf-select
          label="Language"
          [options]="codeLanguages"
          [value]="h.language"
          (valueChange)="patch({ language: $event || 'python' })"
          hint="Must match the project language to be generated."
        />
        <mf-select
          label="Status"
          [options]="codeStatuses"
          [value]="h.status ?? 'complete'"
          (valueChange)="patch({ status: $event || 'complete' })"
        />
      </div>
      @if (h.status === 'scaffold') {
        <mf-callout tone="info"
          >Scaffold code is generated, but the server reports the tool as “not implemented” instead
          of pretending to work.</mf-callout
        >
      }
      <div>
        <mf-field-label>Function body</mf-field-label>
        <mf-code-editor
          [language]="h.language"
          [height]="260"
          [value]="h.source"
          (valueChange)="patch({ source: $event })"
          ariaLabel="Handler source code"
          [path]="'handler-' + uid + (h.language === 'python' ? '.py' : '.ts')"
        />
        <p class="mf-hint">
          Runs inside the generated server with the validated
          <code class="font-mono text-fg">args</code> object in scope.
        </p>
      </div>
    }

    @for (w of warnings(); track w) {
      <mf-callout tone="warning">{{ w }}</mf-callout>
    }
  `,
})
export class HandlerEditorComponent {
  readonly handler = model.required<HandlerSpec>();
  readonly integrations = input<Integration[]>([]);
  readonly projectId = input.required<string>();
  readonly language = input<'python' | 'typescript'>('python');
  readonly operation = input<Operation>('read');
  readonly parameterNames = input<string[]>([]);
  readonly readonly = input(false);

  protected readonly uid = Math.random().toString(36).slice(2, 8);
  protected readonly types = HANDLER_TYPES;
  protected readonly icons = HANDLER_ICONS;
  protected readonly methods = METHODS;
  protected readonly sqlModes = SQL_MODES;
  protected readonly mongoOps = MONGO_OPS;
  protected readonly redisCommands = REDIS_COMMANDS;
  protected readonly fsOps = FS_OPS;
  protected readonly fsWriteModes = FS_WRITE_MODES;
  protected readonly fsAppendModes = FS_APPEND_MODES;
  protected readonly bodyModes: SelectOption<'json' | 'form'>[] = [
    { value: 'json', label: 'JSON' },
    { value: 'form', label: 'Form (urlencoded)' },
  ];
  protected readonly responseFormats: SelectOption<'text' | 'json'>[] = [
    { value: 'text', label: 'Text' },
    { value: 'json', label: 'JSON' },
  ];
  protected readonly codeLanguages: SelectOption<'python' | 'typescript'>[] = [
    { value: 'python', label: 'Python' },
    { value: 'typescript', label: 'TypeScript' },
  ];
  protected readonly codeStatuses: SelectOption<'complete' | 'scaffold'>[] = [
    { value: 'complete', label: 'Complete' },
    { value: 'scaffold', label: 'Scaffold (not implemented yet)' },
  ];
  protected readonly String = String;
  protected readonly asNumber = asNumber;

  protected readonly http = computed(() => this.narrow<HttpHandler>('http'));
  protected readonly sql = computed(() => this.narrow<SqlHandler>('sql'));
  protected readonly mongo = computed(() => this.narrow<MongoHandler>('mongo'));
  protected readonly redis = computed(() => this.narrow<RedisHandler>('redis'));
  protected readonly fs = computed(() => this.narrow<FilesystemHandler>('filesystem'));
  protected readonly llm = computed(() => this.narrow<LlmHandler>('llm'));
  protected readonly staticHandler = computed(() => this.narrow<StaticHandler>('static'));
  protected readonly code = computed(() => this.narrow<CodeHandler>('code'));

  private readonly typeInfo = computed(
    () => HANDLER_TYPES.find((t) => t.type === this.handler().type) ?? HANDLER_TYPES[0],
  );
  protected readonly typeLabel = computed(() => this.typeInfo().label);
  protected readonly needsIntegration = computed(() => this.typeInfo().integration !== null);
  protected readonly compatibleTypes = computed(() =>
    (this.typeInfo().integration ?? []).join(' or '),
  );
  protected readonly compatible = computed(() => {
    const allowed = this.typeInfo().integration ?? [];
    return this.integrations().filter((i) => allowed.includes(i.type));
  });
  protected readonly integrationKey = computed(() => {
    const h = this.handler();
    return 'integration' in h ? h.integration : '';
  });
  protected readonly integrationOptions = computed<SelectOption<string>[]>(() => {
    const options = this.compatible().map((i) => ({ value: i.key, label: `${i.name} (${i.key})` }));
    const key = this.integrationKey();
    if (key && !options.some((o) => o.value === key))
      options.unshift({ value: key, label: `${key} — not defined in this project` });
    return options;
  });
  private readonly selectedIntegration = computed(
    () => this.integrations().find((i) => i.key === this.integrationKey()) ?? null,
  );
  protected readonly integrationHint = computed(() => {
    const i = this.selectedIntegration();
    if (!i) return null;
    if (i.type === 'rest') return i.config.type === 'rest' ? `Base URL: ${i.config.baseUrl}` : null;
    if (i.type === 'llm' || i.type === 'filesystem') return i.description ?? null;
    return i.readOnly ? 'Read-only connection.' : 'Write access is enabled for this integration.';
  });

  protected readonly writes = computed(() => {
    const h = this.handler();
    switch (h.type) {
      case 'sql':
        return WRITE_SQL.test(h.statement) || h.mode === 'execute';
      case 'mongo':
        return WRITE_MONGO.has(h.operation ?? 'find');
      case 'redis':
        return WRITE_REDIS.has(h.command ?? 'get');
      case 'filesystem':
        return WRITE_FS.has(h.operation ?? 'read_text');
      case 'http':
        return !!h.method && h.method !== 'GET';
      default:
        return false;
    }
  });

  protected readonly warnings = computed(() => {
    const out: string[] = [];
    const h = this.handler();
    const params = new Set(this.parameterNames());
    const unknown = handlerPlaceholders(h).filter((p) => !params.has(p));
    if (unknown.length)
      out.push(
        `The handler references ${unknown.map((u) => `“${u}”`).join(', ')}, which ${unknown.length === 1 ? 'is not an input parameter' : 'are not input parameters'}.`,
      );
    if (this.writes() && this.operation() === 'read') {
      out.push(
        'This handler changes data, but the tool is marked as read-only. Set the operation to write or destructive so it goes through approval.',
      );
    }
    const integration = this.selectedIntegration();
    if (this.writes() && integration?.readOnly && h.type !== 'http') {
      out.push(
        `“${integration.name}” is read-only, so this write will be rejected at runtime until an admin enables write access on the integration.`,
      );
    }
    if (h.type === 'code' && h.language !== this.language()) {
      out.push(
        `This project generates ${this.language() === 'python' ? 'Python' : 'TypeScript'}; ${h.language} code is ignored by the generator.`,
      );
    }
    const problem = validateHandler(h);
    if (problem && !(problem.startsWith('Choose') && this.needsIntegration())) out.push(problem);
    return out;
  });

  protected selectType(type: HandlerType): void {
    if (type === this.handler().type) return;
    const allowed = HANDLER_TYPES.find((t) => t.type === type)?.integration ?? [];
    const integration = this.integrations().find((i) => allowed.includes(i.type))?.key ?? '';
    this.handler.set(defaultHandler(type, integration, this.language()));
  }

  protected setFsOperation(value: FilesystemOperation | ''): void {
    const operation = value || 'read_text';
    const mode = this.fs()?.writeMode;
    const keepMode =
      operation === 'write_text' || (operation === 'append_text' && mode !== 'create');
    this.patch({ operation, writeMode: keepMode ? mode : undefined });
  }

  protected patch(changes: Record<string, unknown>): void {
    const next: Record<string, unknown> = { ...this.handler() };
    for (const [key, value] of Object.entries(changes)) {
      if (value === undefined) delete next[key];
      else next[key] = value;
    }
    this.handler.set(next as unknown as HandlerSpec);
  }

  protected emptyToUndefined(record: Record<string, string>): Record<string, string> | undefined {
    return Object.keys(record).length ? record : undefined;
  }

  protected limitValue(text: string): number | string | null {
    if (!text.trim()) return null;
    const n = Number(text);
    return Number.isInteger(n) ? n : text.trim();
  }

  private narrow<T extends HandlerSpec>(type: T['type']): T | null {
    const h = this.handler();
    return h.type === type ? (h as T) : null;
  }
}
