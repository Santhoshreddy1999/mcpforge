import {
  Component,
  Signal,
  computed,
  forwardRef,
  inject,
  input,
  linkedSignal,
  model,
  signal,
} from '@angular/core';
import { prettyJson, tryParseJson } from '../../core/util/json';
import { CodeEditorComponent } from '../editor/code-editor';
import { ButtonComponent } from '../ui/button';
import { SwitchComponent } from '../ui/form/checkbox';
import { uniqueId } from '../ui/form/field';
import { IconComponent } from '../ui/icon/icon';
import { SegmentedComponent, type SegmentOption } from '../ui/tabs';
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
  primaryType,
  removeAt,
  setIn,
  validateForm,
  widgetFor,
} from './schema-form';
import { formatPath, type JsonSchema, type JsonSchemaObject, type SchemaPath } from './validator';

export abstract class SchemaFormContext {
  abstract readonly rootSchema: Signal<JsonSchema>;
  abstract readonly errorMap: Signal<Map<string, string>>;
  abstract readonly revealErrors: Signal<boolean>;
  abstract readonly isDisabled: Signal<boolean>;
  abstract valueAt(path: SchemaPath): unknown;
  abstract setAt(path: SchemaPath, value: unknown): void;
  abstract removeItem(path: SchemaPath, index: number): void;
}

@Component({
  selector: 'mf-schema-field',
  imports: [IconComponent, SwitchComponent],
  host: { class: 'block min-w-0' },
  template: `
    @let node = resolved();
    @let w = widget();
    @switch (w) {
      @case ('object') {
        <fieldset class="rounded-lg border border-line bg-surface/40 p-3.5">
          <legend class="flex items-center gap-2 px-1 text-[13px] font-medium text-fg">
            {{ label() }}
            @if (required()) {
              <span class="text-danger" aria-hidden="true">*</span>
            }
            <span class="font-mono text-2xs font-normal text-fg-subtle">object</span>
          </legend>
          @if (node.description) {
            <p class="mb-3 text-xs text-fg-subtle">{{ node.description }}</p>
          }
          <div class="space-y-3.5">
            @for (prop of properties(); track prop.name) {
              <mf-schema-field
                [schema]="prop.schema"
                [name]="prop.name"
                [path]="childPath(prop.name)"
                [required]="prop.required"
              />
            } @empty {
              <p class="text-xs text-fg-subtle">No fields.</p>
            }
          </div>
          @if (error()) {
            <p class="mf-field-error">{{ error() }}</p>
          }
        </fieldset>
      }
      @case ('array') {
        <div>
          <div class="mb-1.5 flex items-center justify-between gap-2">
            <span class="mf-label !mb-0 flex items-center gap-1.5">
              {{ label() }}
              @if (required()) {
                <span class="text-danger" aria-hidden="true">*</span>
              }
              <span class="font-mono text-2xs font-normal text-fg-subtle">array</span>
            </span>
            <button
              type="button"
              class="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-accent-text hover:bg-accent/10 disabled:opacity-50"
              [disabled]="ctx.isDisabled()"
              (click)="addItem()"
            >
              <mf-icon name="plus" class="size-3.5" /> Add item
            </button>
          </div>
          @if (node.description) {
            <p class="mb-2 text-xs text-fg-subtle">{{ node.description }}</p>
          }
          <div class="space-y-2">
            @for (item of items(); track $index; let i = $index) {
              <div class="flex items-start gap-2">
                <div class="min-w-0 flex-1">
                  <mf-schema-field
                    [schema]="itemSchema()"
                    [name]="label() + ' #' + (i + 1)"
                    [path]="childPath(i)"
                    [required]="true"
                    [compact]="true"
                  />
                </div>
                <button
                  type="button"
                  class="mt-0.5 grid size-8 shrink-0 place-items-center rounded-md text-fg-subtle hover:bg-danger/10 hover:text-danger"
                  [attr.aria-label]="'Remove item ' + (i + 1)"
                  [disabled]="ctx.isDisabled()"
                  (click)="ctx.removeItem(path(), i)"
                >
                  <mf-icon name="trash" class="size-3.5" />
                </button>
              </div>
            } @empty {
              <p
                class="rounded-md border border-dashed border-line px-3 py-2.5 text-xs text-fg-subtle"
              >
                No items yet.
              </p>
            }
          </div>
          @if (error()) {
            <p class="mf-field-error">{{ error() }}</p>
          }
        </div>
      }
      @case ('boolean') {
        <mf-switch
          [checked]="value() === true"
          (checkedChange)="set($event)"
          [disabled]="ctx.isDisabled()"
          [description]="node.description ?? null"
        >
          <span class="flex items-center gap-1.5">
            {{ label() }}
            <span class="font-mono text-2xs font-normal text-fg-subtle">boolean</span>
            @if (value() === undefined && !required()) {
              <span class="text-2xs font-normal text-fg-subtle">(not set)</span>
            }
          </span>
        </mf-switch>
        @if (error()) {
          <p class="mf-field-error">{{ error() }}</p>
        }
      }
      @default {
        <div>
          @if (!compact()) {
            <label [for]="id" class="mf-label flex items-center gap-1.5">
              {{ label() }}
              @if (required()) {
                <span class="text-danger" aria-hidden="true">*</span>
              }
              <span class="font-mono text-2xs font-normal text-fg-subtle">{{ typeHint() }}</span>
            </label>
          }
          @switch (w) {
            @case ('enum') {
              <select
                class="mf-input"
                [id]="id"
                [attr.aria-label]="compact() ? label() : null"
                [attr.aria-invalid]="error() ? true : null"
                [disabled]="ctx.isDisabled()"
                (change)="onEnum($event)"
              >
                <option value="" [selected]="value() === undefined">
                  {{ required() ? 'Choose…' : '— not set —' }}
                </option>
                @for (option of node.enum ?? []; track $index; let i = $index) {
                  <option [value]="i" [selected]="option === value()">{{ option }}</option>
                }
              </select>
            }
            @case ('textarea') {
              <textarea
                class="mf-input min-h-20"
                [id]="id"
                rows="4"
                [value]="textValue()"
                [attr.aria-label]="compact() ? label() : null"
                [attr.aria-invalid]="error() ? true : null"
                [attr.maxlength]="node.maxLength ?? null"
                [disabled]="ctx.isDisabled()"
                (input)="onText($event)"
              ></textarea>
            }
            @case ('json') {
              <textarea
                class="mf-input mf-input-mono min-h-20"
                [id]="id"
                rows="4"
                spellcheck="false"
                [value]="jsonText()"
                [attr.aria-label]="compact() ? label() : null"
                [attr.aria-invalid]="error() || jsonError() ? true : null"
                [disabled]="ctx.isDisabled()"
                (input)="onJson($event)"
              ></textarea>
            }
            @default {
              <input
                class="mf-input"
                [class.mf-input-mono]="w === 'integer' || w === 'number'"
                [id]="id"
                [type]="inputType()"
                [attr.inputmode]="w === 'integer' ? 'numeric' : w === 'number' ? 'decimal' : null"
                [value]="
                  w === 'integer' || w === 'number'
                    ? numberText()
                    : w === 'datetime'
                      ? localDateTime()
                      : textValue()
                "
                [attr.placeholder]="placeholder()"
                [attr.maxlength]="node.maxLength ?? null"
                [attr.aria-label]="compact() ? label() : null"
                [attr.aria-invalid]="error() || numberError() ? true : null"
                [attr.aria-describedby]="
                  error() || numberError() ? id + '-error' : node.description ? id + '-hint' : null
                "
                [disabled]="ctx.isDisabled()"
                (input)="onInput($event)"
              />
            }
          }
          @if (numberError() || jsonError() || error(); as message) {
            <p [id]="id + '-error'" class="mf-field-error">{{ message }}</p>
          } @else if (node.description && !compact()) {
            <p [id]="id + '-hint'" class="mf-hint">{{ node.description }}</p>
          }
        </div>
      }
    }
  `,
})
export class SchemaFieldComponent {
  readonly schema = input.required<JsonSchema>();
  readonly name = input.required<string>();
  readonly path = input.required<SchemaPath>();
  readonly required = input(false);
  readonly compact = input(false);

  protected readonly ctx = inject(SchemaFormContext);
  protected readonly id = uniqueId('mf-sf');

  protected readonly resolved = computed<JsonSchemaObject>(() =>
    normalizeSchema(this.schema(), this.ctx.rootSchema()),
  );
  protected readonly widget = computed(() => widgetFor(this.resolved()));
  protected readonly label = computed(() => this.resolved().title || this.name());
  protected readonly value = computed(() => this.ctx.valueAt(this.path()));
  protected readonly textValue = computed(() => {
    const v = this.value();
    return v === undefined || v === null ? '' : String(v);
  });
  protected readonly localDateTime = computed(() => isoToLocalInput(this.value()));

  protected readonly error = computed(() =>
    this.ctx.revealErrors() ? (this.ctx.errorMap().get(formatPath(this.path())) ?? null) : null,
  );

  protected readonly numberText = linkedSignal<unknown, string>({
    source: this.value,
    computation: (value, previous) => {
      if (previous && parseNumberInput(previous.value, false).value === value)
        return previous.value;
      return value === undefined || value === null ? '' : String(value);
    },
  });
  protected readonly numberError = signal<string | null>(null);

  protected readonly jsonText = linkedSignal<unknown, string>({
    source: this.value,
    computation: (value, previous) => {
      if (previous) {
        const parsed = tryParseJson(previous.value);
        if (parsed.ok && JSON.stringify(parsed.value) === JSON.stringify(value))
          return previous.value;
      }
      return value === undefined ? '' : prettyJson(value);
    },
  });
  protected readonly jsonError = signal<string | null>(null);

  protected readonly properties = computed(() => {
    const node = this.resolved();
    const required = new Set(node.required ?? []);
    return Object.entries(node.properties ?? {}).map(([name, schema]) => ({
      name,
      schema,
      required: required.has(name),
    }));
  });

  protected readonly itemSchema = computed<JsonSchema>(() => this.resolved().items ?? {});
  protected readonly items = computed(() => {
    const v = this.value();
    return Array.isArray(v) ? v : [];
  });

  protected readonly typeHint = computed(() => {
    const node = this.resolved();
    const type = primaryType(node) ?? 'any';
    return node.format ? `${type} · ${node.format}` : type;
  });

  protected readonly inputType = computed(() => {
    switch (this.widget()) {
      case 'date':
        return 'date';
      case 'datetime':
        return 'datetime-local';
      case 'time':
        return 'time';
      default: {
        const format = this.resolved().format;
        return format === 'email' ? 'email' : format === 'uri' ? 'url' : 'text';
      }
    }
  });

  protected readonly placeholder = computed(() => {
    const node = this.resolved();
    if (Array.isArray(node.examples) && node.examples.length) return String(node.examples[0]);
    if (node.default !== undefined) return `Default: ${String(node.default)}`;
    if (node.format === 'uuid') return '00000000-0000-0000-0000-000000000000';
    if (node.format === 'uri') return 'https://…';
    const w = this.widget();
    if (w === 'integer' || w === 'number') {
      const parts = [];
      if (node.minimum !== undefined) parts.push(`≥ ${node.minimum}`);
      if (node.exclusiveMinimum !== undefined) parts.push(`> ${node.exclusiveMinimum}`);
      if (node.maximum !== undefined) parts.push(`≤ ${node.maximum}`);
      return parts.join(', ') || null;
    }
    return null;
  });

  childPath(key: string | number): SchemaPath {
    return [...this.path(), key];
  }

  protected set(value: unknown): void {
    this.ctx.setAt(this.path(), value);
  }

  protected addItem(): void {
    const item = normalizeSchema(this.itemSchema(), this.ctx.rootSchema());
    const type = primaryType(item);
    const initial = type === 'object' ? initialValue(item) : type === 'boolean' ? false : undefined;
    this.ctx.setAt([...this.path(), this.items().length], initial);
  }

  protected onInput(event: Event): void {
    const text = (event.target as HTMLInputElement).value;
    const w = this.widget();
    if (w === 'integer' || w === 'number') {
      this.numberText.set(text);
      const parsed = parseNumberInput(text, w === 'integer');
      this.numberError.set(parsed.error);
      if (!parsed.error) this.set(parsed.value);
      return;
    }
    if (w === 'datetime') {
      this.set(localInputToIso(text));
      return;
    }
    this.set(text === '' ? undefined : text);
  }

  protected onText(event: Event): void {
    const text = (event.target as HTMLTextAreaElement).value;
    this.set(text === '' ? undefined : text);
  }

  protected onEnum(event: Event): void {
    const raw = (event.target as HTMLSelectElement).value;
    const options = this.resolved().enum ?? [];
    this.set(raw === '' ? undefined : options[Number(raw)]);
  }

  protected onJson(event: Event): void {
    const text = (event.target as HTMLTextAreaElement).value;
    this.jsonText.set(text);
    if (!text.trim()) {
      this.jsonError.set(null);
      this.set(undefined);
      return;
    }
    const parsed = tryParseJson(text);
    this.jsonError.set(parsed.ok ? null : 'Not valid JSON yet.');
    if (parsed.ok) this.set(parsed.value);
  }
}

/**
 * Renders a form for a JSON Schema (tool `inputSchema`) with an optional raw-JSON mode.
 * `value` holds the arguments object; `valid` / `errors` reflect schema validation.
 */
@Component({
  selector: 'mf-schema-form',
  imports: [SchemaFieldComponent, SegmentedComponent, CodeEditorComponent, ButtonComponent],
  providers: [{ provide: SchemaFormContext, useExisting: forwardRef(() => SchemaFormComponent) }],
  host: { class: 'block min-w-0' },
  template: `
    @if (toolbar()) {
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <mf-segmented
          [options]="modes"
          [(value)]="mode"
          label="Input mode"
          (valueChange)="onModeChange($event)"
        />
        <div class="flex items-center gap-1">
          <button
            mfButton
            variant="ghost"
            size="xs"
            icon="wand-sparkles"
            type="button"
            [disabled]="disabled()"
            (click)="fillExample()"
          >
            Fill example
          </button>
          <button
            mfButton
            variant="ghost"
            size="xs"
            icon="rotate-ccw"
            type="button"
            [disabled]="disabled()"
            (click)="reset()"
          >
            Reset
          </button>
        </div>
      </div>
    }
    @if (mode() === 'form') {
      @if (rootProperties().length) {
        <div class="space-y-4">
          @for (prop of rootProperties(); track prop.name) {
            <mf-schema-field
              [schema]="prop.schema"
              [name]="prop.name"
              [path]="[prop.name]"
              [required]="prop.required"
            />
          }
        </div>
      } @else {
        <p class="rounded-md border border-dashed border-line px-3 py-3 text-[13px] text-fg-subtle">
          This takes no arguments.
        </p>
      }
    } @else {
      <mf-code-editor
        language="json"
        [value]="rawText()"
        (valueChange)="onRaw($event)"
        [schema]="schema()"
        [height]="rawHeight()"
        [readOnly]="disabled()"
        ariaLabel="Arguments as JSON"
      />
      @if (rawError()) {
        <p class="mf-field-error">{{ rawError() }}</p>
      } @else if (revealErrors() && errors().length) {
        <ul class="mt-2 space-y-0.5 text-xs text-danger">
          @for (err of errors().slice(0, 5); track $index) {
            <li>
              <code>{{ pathLabel(err.path) || '(root)' }}</code> — {{ err.message }}
            </li>
          }
        </ul>
      }
    }
  `,
})
export class SchemaFormComponent extends SchemaFormContext {
  readonly schema = input.required<JsonSchema>();
  readonly value = model<Record<string, unknown>>({});
  readonly showErrors = input(false);
  readonly toolbar = input(true);
  readonly disabled = input(false);
  readonly rawHeight = input<string | number>(240);

  protected readonly modes: SegmentOption<'form' | 'json'>[] = [
    { value: 'form', label: 'Form', icon: 'list' },
    { value: 'json', label: 'JSON', icon: 'braces' },
  ];
  readonly mode = signal<'form' | 'json'>('form');
  protected readonly rawText = signal('{}');
  protected readonly rawError = signal<string | null>(null);

  readonly rootSchema = computed(() => this.schema());
  readonly isDisabled = computed(() => this.disabled());
  readonly revealErrors = computed(() => this.showErrors());
  readonly errors = computed(() => validateForm(this.schema(), this.value()));
  readonly errorMap = computed(() => errorsByPath(this.errors()));
  readonly valid = computed(() => this.errors().length === 0 && !this.rawError());

  protected readonly rootProperties = computed(() => {
    const node = normalizeSchema(this.schema(), this.schema());
    const required = new Set(node.required ?? []);
    return Object.entries(node.properties ?? {}).map(([name, schema]) => ({
      name,
      schema,
      required: required.has(name),
    }));
  });

  /** The arguments to send: undefined/empty entries removed. */
  payload(): Record<string, unknown> {
    const cleaned = cleanValue(this.value());
    return cleaned !== null && typeof cleaned === 'object' && !Array.isArray(cleaned)
      ? (cleaned as Record<string, unknown>)
      : {};
  }

  valueAt(path: SchemaPath): unknown {
    return getIn(this.value(), path);
  }

  setAt(path: SchemaPath, value: unknown): void {
    this.value.update((current) => setIn(current ?? {}, path, value));
  }

  removeItem(path: SchemaPath, index: number): void {
    this.value.update((current) => removeAt(current ?? {}, path, index));
  }

  fillExample(): void {
    const example = exampleValue(this.schema());
    if (example && typeof example === 'object' && !Array.isArray(example))
      this.value.set(example as Record<string, unknown>);
    this.syncRaw();
  }

  reset(): void {
    this.value.set(initialValue(this.schema()));
    this.syncRaw();
  }

  protected onModeChange(mode: 'form' | 'json'): void {
    if (mode === 'json') this.syncRaw();
    else this.rawError.set(null);
  }

  protected onRaw(text: string): void {
    this.rawText.set(text);
    const parsed = tryParseJson<unknown>(text);
    if (!parsed.ok) {
      this.rawError.set(`Invalid JSON: ${parsed.error}`);
      return;
    }
    if (parsed.value === null || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
      this.rawError.set('Arguments must be a JSON object.');
      return;
    }
    this.rawError.set(null);
    this.value.set(parsed.value as Record<string, unknown>);
  }

  protected pathLabel(path: SchemaPath): string {
    return formatPath(path);
  }

  private syncRaw(): void {
    this.rawText.set(prettyJson(this.payload()));
    this.rawError.set(null);
  }
}
