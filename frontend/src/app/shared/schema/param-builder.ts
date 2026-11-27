import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input, model, signal } from '@angular/core';
import { CheckboxComponent, SwitchComponent } from '../ui/form/checkbox';
import { IconComponent } from '../ui/icon/icon';
import { TooltipDirective } from '../ui/tooltip';
import {
  FIELD_KINDS,
  changeKind,
  fieldToSchema,
  kindInfo,
  newField,
  type FieldIssue,
  type FieldKind,
  type FieldModel,
} from './schema-fields';

type NumericKey =
  | 'minLength'
  | 'maxLength'
  | 'minimum'
  | 'maximum'
  | 'exclusiveMinimum'
  | 'exclusiveMaximum'
  | 'multipleOf'
  | 'minItems'
  | 'maxItems';

/**
 * Visual JSON Schema builder for tool parameters. Emits the full field list on every change;
 * convert with `fieldsToObjectSchema`. Nested objects and object array items recurse.
 */
@Component({
  selector: 'mf-param-builder',
  imports: [
    NgTemplateOutlet,
    IconComponent,
    CheckboxComponent,
    SwitchComponent,
    CdkMenuTrigger,
    CdkMenu,
    CdkMenuItem,
    TooltipDirective,
  ],
  host: { class: 'block' },
  template: `
    <ul class="space-y-2" [attr.aria-label]="depth() === 0 ? 'Parameters' : 'Nested fields'">
      @for (
        field of fields();
        track field.uid;
        let i = $index;
        let first = $first;
        let last = $last
      ) {
        @let info = kind(field.kind);
        @let open = expanded().has(field.uid);
        @let fieldIssues = issuesFor(field.uid);
        <li
          class="rounded-lg border bg-surface transition-colors duration-150"
          [class]="
            fieldIssues.length ? 'border-danger/40' : open ? 'border-line-strong' : 'border-line'
          "
          [attr.data-testid]="'param-' + (field.name || i)"
        >
          <div class="flex flex-wrap items-center gap-2 p-2 sm:flex-nowrap">
            <button
              type="button"
              class="grid size-7 shrink-0 place-items-center rounded-md text-fg-subtle hover:bg-elevated hover:text-fg"
              [attr.aria-expanded]="open"
              [attr.aria-label]="
                (open ? 'Collapse' : 'Expand') +
                ' settings for ' +
                (field.name || 'parameter ' + (i + 1))
              "
              (click)="toggle(field.uid)"
            >
              <mf-icon [name]="open ? 'chevron-down' : 'chevron-right'" class="size-4" />
            </button>
            <input
              class="mf-input mf-input-mono h-8 min-w-0 flex-1 basis-40 py-1"
              [value]="field.name"
              placeholder="parameter_name"
              spellcheck="false"
              autocomplete="off"
              [attr.aria-label]="'Parameter ' + (i + 1) + ' name'"
              [attr.aria-invalid]="fieldIssues.length ? true : null"
              (input)="patch(field.uid, { name: inputValue($event) })"
            />
            <div class="relative shrink-0">
              <mf-icon
                [name]="info.icon"
                class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-subtle"
              />
              <select
                class="mf-input h-8 w-36 py-1 pl-8 text-xs"
                [attr.aria-label]="'Parameter ' + (i + 1) + ' type'"
                (change)="setKind(field, selectValue($event))"
              >
                @for (k of kinds; track k.kind) {
                  <option [value]="k.kind" [selected]="k.kind === field.kind">{{ k.label }}</option>
                }
              </select>
            </div>
            <mf-checkbox
              class="shrink-0"
              [checked]="field.required"
              (checkedChange)="patch(field.uid, { required: $event })"
              [ariaLabel]="'Parameter ' + (i + 1) + ' required'"
            >
              <span class="text-xs">Required</span>
            </mf-checkbox>
            <div class="ml-auto flex shrink-0 items-center">
              <button
                type="button"
                [class]="iconBtn"
                [disabled]="first"
                mfTooltip="Move up"
                aria-label="Move up"
                (click)="move(i, -1)"
              >
                <mf-icon name="arrow-up" class="size-3.5" />
              </button>
              <button
                type="button"
                [class]="iconBtn"
                [disabled]="last"
                mfTooltip="Move down"
                aria-label="Move down"
                (click)="move(i, 1)"
              >
                <mf-icon name="arrow-down" class="size-3.5" />
              </button>
              <button
                type="button"
                [class]="iconBtn"
                mfTooltip="Duplicate"
                aria-label="Duplicate parameter"
                (click)="duplicate(i)"
              >
                <mf-icon name="copy" class="size-3.5" />
              </button>
              <button
                type="button"
                [class]="iconBtn + ' hover:!text-danger'"
                mfTooltip="Remove"
                [attr.aria-label]="'Remove parameter ' + (field.name || i + 1)"
                (click)="remove(field.uid)"
              >
                <mf-icon name="trash" class="size-3.5" />
              </button>
            </div>
          </div>

          @if (fieldIssues.length) {
            <ul class="-mt-1 px-11 pb-2 text-xs text-danger">
              @for (issue of fieldIssues; track $index) {
                <li>{{ issue.message }}</li>
              }
            </ul>
          }

          @if (field.kind === 'enum') {
            <div class="border-t border-line px-3 py-3 sm:pl-11">
              <p class="mb-1.5 text-xs font-medium text-fg-muted">Allowed values</p>
              <div class="flex flex-wrap items-center gap-1.5">
                @for (value of field.enumValues ?? []; track $index; let vi = $index) {
                  <span
                    class="inline-flex h-6 items-center gap-1 rounded-sm border border-line bg-elevated pr-1 pl-2 font-mono text-xs text-fg"
                  >
                    {{ value }}
                    <button
                      type="button"
                      class="grid size-4 place-items-center rounded-xs text-fg-subtle hover:text-danger"
                      [attr.aria-label]="'Remove value ' + value"
                      (click)="removeEnum(field, vi)"
                    >
                      <mf-icon name="x" class="size-3" />
                    </button>
                  </span>
                }
                <input
                  class="mf-input mf-input-mono h-7 w-44 py-0.5 text-xs"
                  placeholder="Add value, press Enter"
                  [attr.aria-label]="
                    'Add allowed value for ' + (field.name || 'parameter ' + (i + 1))
                  "
                  (keydown.enter)="addEnum(field, $event)"
                  (keydown.comma)="addEnum(field, $event)"
                  (blur)="addEnum(field, $event)"
                />
              </div>
              <p class="mf-hint">
                Sent as <code class="font-mono">"enum"</code> in the schema; clients show these as
                choices.
              </p>
            </div>
          } @else if (field.kind === 'date' || field.kind === 'datetime') {
            <p class="border-t border-line px-3 py-2.5 text-xs text-fg-subtle sm:pl-11">
              Exposed as <code class="font-mono text-fg-muted">type: string</code>,
              <code class="font-mono text-fg-muted"
                >format: {{ field.kind === 'date' ? 'date' : 'date-time' }}</code
              >
              — e.g.
              <code class="font-mono text-fg-muted">{{
                field.kind === 'date' ? '2026-11-27' : '2026-11-27T09:30:00Z'
              }}</code>.
            </p>
          }

          @if (open) {
            <div class="space-y-4 border-t border-line px-3 py-3.5 sm:pl-11">
              <div class="grid gap-3 sm:grid-cols-2">
                <label class="block sm:col-span-2">
                  <span class="mf-label">Description</span>
                  <textarea
                    class="mf-input min-h-14"
                    rows="2"
                    [value]="field.description ?? ''"
                    placeholder="Explain what this parameter means — AI clients read this."
                    (input)="patch(field.uid, { description: inputValue($event) })"
                  ></textarea>
                </label>
                <label class="block">
                  <span class="mf-label"
                    >Title <span class="font-normal text-fg-subtle">(optional)</span></span
                  >
                  <input
                    class="mf-input"
                    [value]="field.title ?? ''"
                    (input)="patch(field.uid, { title: inputValue($event) })"
                  />
                </label>
                @if (field.kind !== 'array' && field.kind !== 'object') {
                  <label class="block">
                    <span class="mf-label"
                      >Default <span class="font-normal text-fg-subtle">(optional)</span></span
                    >
                    @if (field.kind === 'boolean') {
                      <select class="mf-input" (change)="setDefault(field, selectValue($event))">
                        <option value="" [selected]="field.defaultValue === undefined">
                          No default
                        </option>
                        <option value="true" [selected]="field.defaultValue === true">true</option>
                        <option value="false" [selected]="field.defaultValue === false">
                          false
                        </option>
                      </select>
                    } @else if (field.kind === 'enum') {
                      <select class="mf-input" (change)="setDefault(field, selectValue($event))">
                        <option value="" [selected]="field.defaultValue === undefined">
                          No default
                        </option>
                        @for (value of field.enumValues ?? []; track $index) {
                          <option [value]="value" [selected]="String(field.defaultValue) === value">
                            {{ value }}
                          </option>
                        }
                      </select>
                    } @else {
                      <input
                        class="mf-input"
                        [class.mf-input-mono]="field.kind === 'integer' || field.kind === 'number'"
                        [type]="field.kind === 'date' ? 'date' : 'text'"
                        [attr.inputmode]="
                          field.kind === 'integer'
                            ? 'numeric'
                            : field.kind === 'number'
                              ? 'decimal'
                              : null
                        "
                        [value]="field.defaultValue ?? ''"
                        (change)="setDefault(field, inputValue($event))"
                      />
                    }
                  </label>
                }
              </div>

              @switch (field.kind) {
                @case ('string') {
                  <div class="grid gap-3 sm:grid-cols-4">
                    <label class="block">
                      <span class="mf-label">Min length</span>
                      <input
                        class="mf-input mf-input-mono"
                        inputmode="numeric"
                        [value]="field.minLength ?? ''"
                        (input)="setNumber(field, 'minLength', $event)"
                      />
                    </label>
                    <label class="block">
                      <span class="mf-label">Max length</span>
                      <input
                        class="mf-input mf-input-mono"
                        inputmode="numeric"
                        [value]="field.maxLength ?? ''"
                        (input)="setNumber(field, 'maxLength', $event)"
                      />
                    </label>
                    <label class="block sm:col-span-2">
                      <span class="mf-label">Format</span>
                      <select class="mf-input" (change)="setFormat(field, selectValue($event))">
                        <option value="" [selected]="!field.format">Any text</option>
                        <option value="email" [selected]="field.format === 'email'">Email</option>
                        <option value="uri" [selected]="field.format === 'uri'">URI</option>
                        <option value="uuid" [selected]="field.format === 'uuid'">UUID</option>
                        <option value="time" [selected]="field.format === 'time'">Time</option>
                      </select>
                    </label>
                    <label class="block sm:col-span-4">
                      <span class="mf-label"
                        >Pattern
                        <span class="font-normal text-fg-subtle">(regular expression)</span></span
                      >
                      <input
                        class="mf-input mf-input-mono"
                        spellcheck="false"
                        placeholder="^[A-Z]{2}-\\d+$"
                        [value]="field.pattern ?? ''"
                        (input)="patch(field.uid, { pattern: inputValue($event) || null })"
                      />
                    </label>
                  </div>
                }
                @case ('integer') {
                  <ng-container *ngTemplateOutlet="numberKeywords; context: { $implicit: field }" />
                }
                @case ('number') {
                  <ng-container *ngTemplateOutlet="numberKeywords; context: { $implicit: field }" />
                }
                @case ('enum') {
                  <label class="block max-w-60">
                    <span class="mf-label">Value type</span>
                    <select
                      class="mf-input"
                      (change)="
                        patch(field.uid, {
                          enumType: selectValue($event) === 'integer' ? 'integer' : 'string',
                        })
                      "
                    >
                      <option value="string" [selected]="field.enumType !== 'integer'">
                        Text values
                      </option>
                      <option value="integer" [selected]="field.enumType === 'integer'">
                        Whole numbers
                      </option>
                    </select>
                  </label>
                }
                @case ('array') {
                  <div class="space-y-3">
                    <div class="grid gap-3 sm:grid-cols-4">
                      <label class="block sm:col-span-2">
                        <span class="mf-label">Item type</span>
                        <select class="mf-input" (change)="setItemKind(field, selectValue($event))">
                          @for (k of itemKinds; track k.kind) {
                            <option [value]="k.kind" [selected]="k.kind === field.items?.kind">
                              {{ k.label }}
                            </option>
                          }
                        </select>
                      </label>
                      <label class="block">
                        <span class="mf-label">Min items</span>
                        <input
                          class="mf-input mf-input-mono"
                          inputmode="numeric"
                          [value]="field.minItems ?? ''"
                          (input)="setNumber(field, 'minItems', $event)"
                        />
                      </label>
                      <label class="block">
                        <span class="mf-label">Max items</span>
                        <input
                          class="mf-input mf-input-mono"
                          inputmode="numeric"
                          [value]="field.maxItems ?? ''"
                          (input)="setNumber(field, 'maxItems', $event)"
                        />
                      </label>
                    </div>
                    <mf-checkbox
                      [checked]="!!field.uniqueItems"
                      (checkedChange)="patch(field.uid, { uniqueItems: $event })"
                      >Items must be unique</mf-checkbox
                    >
                    @if (field.items?.kind === 'object') {
                      <div class="rounded-lg border border-dashed border-line p-3">
                        <p class="mb-2 text-xs font-medium text-fg-muted">Fields of each item</p>
                        <mf-param-builder
                          [fields]="field.items?.properties ?? []"
                          (fieldsChange)="patchItems(field, { properties: $event })"
                          [depth]="depth() + 1"
                          [issues]="issues()"
                        />
                      </div>
                    } @else if (field.items?.kind === 'enum') {
                      <label class="block">
                        <span class="mf-label"
                          >Allowed item values
                          <span class="font-normal text-fg-subtle">(comma separated)</span></span
                        >
                        <input
                          class="mf-input mf-input-mono"
                          [value]="(field.items?.enumValues ?? []).join(', ')"
                          (change)="
                            patchItems(field, { enumValues: splitList(inputValue($event)) })
                          "
                        />
                      </label>
                    }
                  </div>
                }
                @case ('object') {
                  <div class="space-y-3">
                    <div class="rounded-lg border border-dashed border-line p-3">
                      <p class="mb-2 text-xs font-medium text-fg-muted">Nested fields</p>
                      <mf-param-builder
                        [fields]="field.properties ?? []"
                        (fieldsChange)="patch(field.uid, { properties: $event })"
                        [depth]="depth() + 1"
                        [issues]="issues()"
                      />
                    </div>
                    <mf-switch
                      [checked]="!!field.additionalProperties"
                      (checkedChange)="patch(field.uid, { additionalProperties: $event })"
                      description="When off, unknown keys are rejected (recommended)."
                    >
                      Allow extra keys
                    </mf-switch>
                  </div>
                }
              }
              <details class="group">
                <summary class="cursor-pointer text-xs text-fg-subtle select-none hover:text-fg">
                  Generated schema
                </summary>
                <pre
                  class="mt-2 overflow-auto rounded-md border border-line bg-code p-2.5 font-mono text-[11.5px] leading-relaxed text-fg-muted"
                  >{{ schemaPreview(field) }}</pre>
              </details>
            </div>
          }
        </li>
      } @empty {
        <li class="rounded-lg border border-dashed border-line px-4 py-6 text-center">
          <p class="text-[13px] text-fg-muted">
            {{ depth() === 0 ? 'No parameters yet.' : 'No fields yet.' }}
          </p>
          @if (depth() === 0) {
            <p class="mt-1 text-xs text-fg-subtle">
              Parameters become the tool's input schema — the arguments an AI client must provide.
            </p>
          }
        </li>
      }
    </ul>

    <div class="mt-2.5">
      <button
        type="button"
        [cdkMenuTriggerFor]="addMenu"
        class="inline-flex h-8 items-center gap-1.5 rounded-md border border-dashed border-line-strong px-3 text-xs font-medium text-fg-muted transition-colors duration-150 hover:border-accent/60 hover:text-fg"
      >
        <mf-icon name="plus" class="size-3.5" />
        {{ depth() === 0 ? 'Add parameter' : 'Add field' }}
      </button>
      <ng-template #addMenu>
        <div cdkMenu class="mf-menu w-72">
          @for (k of kinds; track k.kind) {
            <button
              cdkMenuItem
              type="button"
              class="mf-menu-item items-start"
              (cdkMenuItemTriggered)="add(k.kind)"
            >
              <mf-icon [name]="k.icon" class="mt-0.5 size-3.5" />
              <span class="min-w-0">
                <span class="block text-fg">{{ k.label }}</span>
                <span class="block text-2xs text-fg-subtle">{{ k.hint }}</span>
              </span>
            </button>
          }
        </div>
      </ng-template>
    </div>

    <ng-template #numberKeywords let-field>
      <div class="grid gap-3 sm:grid-cols-5">
        <label class="block">
          <span class="mf-label">Minimum</span>
          <input
            class="mf-input mf-input-mono"
            inputmode="decimal"
            [value]="field.minimum ?? ''"
            (input)="setNumber(field, 'minimum', $event)"
          />
        </label>
        <label class="block">
          <span class="mf-label">Maximum</span>
          <input
            class="mf-input mf-input-mono"
            inputmode="decimal"
            [value]="field.maximum ?? ''"
            (input)="setNumber(field, 'maximum', $event)"
          />
        </label>
        <label class="block">
          <span class="mf-label">Excl. min</span>
          <input
            class="mf-input mf-input-mono"
            inputmode="decimal"
            [value]="field.exclusiveMinimum ?? ''"
            (input)="setNumber(field, 'exclusiveMinimum', $event)"
          />
        </label>
        <label class="block">
          <span class="mf-label">Excl. max</span>
          <input
            class="mf-input mf-input-mono"
            inputmode="decimal"
            [value]="field.exclusiveMaximum ?? ''"
            (input)="setNumber(field, 'exclusiveMaximum', $event)"
          />
        </label>
        <label class="block">
          <span class="mf-label">Multiple of</span>
          <input
            class="mf-input mf-input-mono"
            inputmode="decimal"
            [value]="field.multipleOf ?? ''"
            (input)="setNumber(field, 'multipleOf', $event)"
          />
        </label>
      </div>
    </ng-template>
  `,
})
export class ParamBuilderComponent {
  readonly fields = model<FieldModel[]>([]);
  readonly depth = input(0);
  readonly issues = input<FieldIssue[]>([]);

  protected readonly kinds = FIELD_KINDS;
  protected readonly itemKinds = FIELD_KINDS.filter((k) => k.kind !== 'array');
  protected readonly expanded = signal<Set<string>>(new Set());
  protected readonly String = String;
  protected readonly iconBtn =
    'grid size-7 place-items-center rounded-md text-fg-subtle transition-colors duration-150 hover:bg-elevated hover:text-fg disabled:pointer-events-none disabled:opacity-30';

  private readonly issueMap = computed(() => {
    const map = new Map<string, FieldIssue[]>();
    for (const issue of this.issues()) map.set(issue.uid, [...(map.get(issue.uid) ?? []), issue]);
    return map;
  });

  protected kind(kind: FieldKind) {
    return kindInfo(kind);
  }

  protected issuesFor(uid: string): FieldIssue[] {
    return this.issueMap().get(uid) ?? [];
  }

  protected inputValue(event: Event): string {
    return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
  }

  protected selectValue(event: Event): string {
    return (event.target as HTMLSelectElement).value;
  }

  protected splitList(text: string): string[] {
    return text
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
  }

  protected schemaPreview(field: FieldModel): string {
    return JSON.stringify({ [field.name || 'parameter']: fieldToSchema(field) }, null, 2);
  }

  toggle(uid: string): void {
    this.expanded.update((set) => {
      const next = new Set(set);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  }

  add(kind: FieldKind): void {
    const field = newField(kind);
    this.fields.update((list) => [...list, field]);
    if (kind === 'object' || kind === 'array') this.toggle(field.uid);
    setTimeout(() => {
      const inputs = document.querySelectorAll<HTMLInputElement>(
        `[aria-label="Parameter ${this.fields().length} name"]`,
      );
      inputs[inputs.length - 1]?.focus();
    });
  }

  patch(uid: string, changes: Partial<FieldModel>): void {
    this.fields.update((list) => list.map((f) => (f.uid === uid ? { ...f, ...changes } : f)));
  }

  setKind(field: FieldModel, kind: string): void {
    const next = changeKind(this.latest(field), kind as FieldKind);
    this.fields.update((list) => list.map((f) => (f.uid === field.uid ? next : f)));
  }

  setItemKind(field: FieldModel, kind: string): void {
    const current = this.latest(field).items ?? newField('string', 'item');
    this.patch(field.uid, { items: changeKind(current, kind as FieldKind) });
  }

  patchItems(field: FieldModel, changes: Partial<FieldModel>): void {
    const current = this.latest(field).items ?? newField('string', 'item');
    this.patch(field.uid, { items: { ...current, ...changes } });
  }

  setNumber(field: FieldModel, key: NumericKey, event: Event): void {
    const text = this.inputValue(event).trim();
    const value = text === '' ? null : Number(text);
    this.patch(field.uid, {
      [key]: value === null || Number.isFinite(value) ? value : null,
    } as Partial<FieldModel>);
  }

  setFormat(field: FieldModel, format: string): void {
    this.patch(field.uid, {
      format:
        format === 'email' || format === 'uri' || format === 'uuid' || format === 'time'
          ? format
          : null,
    });
  }

  setDefault(template: FieldModel, raw: string): void {
    const field = this.latest(template);
    let value: unknown = raw === '' ? undefined : raw;
    if (raw !== '') {
      if (field.kind === 'boolean') value = raw === 'true';
      else if (field.kind === 'integer' || field.kind === 'number')
        value = Number.isFinite(Number(raw)) ? Number(raw) : undefined;
      else if (field.kind === 'enum' && field.enumType === 'integer') value = Number(raw);
    }
    this.patch(field.uid, { defaultValue: value });
  }

  addEnum(field: FieldModel, event: Event): void {
    const input = event.target as HTMLInputElement;
    const values = this.splitList(input.value);
    if (event instanceof KeyboardEvent) event.preventDefault();
    if (!values.length) return;
    const existing = this.latest(field).enumValues ?? [];
    this.patch(field.uid, {
      enumValues: [...existing, ...values.filter((v) => !existing.includes(v))],
    });
    input.value = '';
  }

  removeEnum(field: FieldModel, index: number): void {
    this.patch(field.uid, {
      enumValues: (this.latest(field).enumValues ?? []).filter((_, i) => i !== index),
    });
  }

  move(index: number, delta: number): void {
    this.fields.update((list) => {
      const target = index + delta;
      if (target < 0 || target >= list.length) return list;
      const next = [...list];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  duplicate(index: number): void {
    this.fields.update((list) => {
      const copy = structuredClone(list[index]);
      const fresh = reuid(copy);
      fresh.name = `${copy.name}_copy`.slice(0, 64);
      return [...list.slice(0, index + 1), fresh, ...list.slice(index + 1)];
    });
  }

  remove(uid: string): void {
    this.fields.update((list) => list.filter((f) => f.uid !== uid));
  }

  /** Template handlers receive the field as last rendered; events can arrive before the next render. */
  private latest(field: FieldModel): FieldModel {
    return this.fields().find((f) => f.uid === field.uid) ?? field;
  }
}

function reuid(field: FieldModel): FieldModel {
  const fresh = newField(field.kind);
  return {
    ...field,
    uid: fresh.uid,
    items: field.items ? reuid(field.items) : undefined,
    properties: field.properties?.map(reuid),
  };
}
