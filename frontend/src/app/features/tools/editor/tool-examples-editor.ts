import { Component, computed, input, model } from '@angular/core';
import type {
  HandlerType,
  SchemaNode,
  ToolExample,
  ToolTestCase,
} from '../../../core/models/manifest';
import { exampleValue } from '../../../shared/schema/schema-form';
import type { JsonSchema } from '../../../shared/schema/validator';
import { ButtonComponent } from '../../../shared/ui/button';
import { CardComponent } from '../../../shared/ui/card';
import { SwitchComponent } from '../../../shared/ui/form/checkbox';
import { InputComponent } from '../../../shared/ui/form/input';
import { JsonFieldComponent } from '../../../shared/ui/form/json-field';
import { IconButtonComponent } from '../../../shared/ui/icon-button';

const MOCK_HINTS: Partial<Record<HandlerType, string>> = {
  http: 'Canned upstream response: { "status": 200, "body": { … }, "headers": { … } }',
  sql: 'Canned database result: { "rows": [ … ], "rowcount": 1 }',
  mongo: 'Canned result: { "documents": [ … ] } or { "result": { … } }',
  redis: 'Canned value: { "value": "…" }',
  llm: 'Canned model answer: { "text": "…" }',
  filesystem: 'Files to seed the store with: { "files": { "notes/today.md": "…" } }',
};

/** Usage examples (shown to clients) and generated test cases for a tool. */
@Component({
  selector: 'mf-tool-examples-editor',
  imports: [
    ButtonComponent,
    CardComponent,
    SwitchComponent,
    InputComponent,
    JsonFieldComponent,
    IconButtonComponent,
  ],
  host: { class: 'block space-y-4' },
  template: `
    <mf-card
      title="Examples"
      icon="lightbulb"
      description="Typical calls with realistic arguments. They are published with the tool and help models fill parameters correctly."
    >
      <button cardActions mfButton size="sm" icon="plus" type="button" (click)="addExample()">
        Add example
      </button>
      <div class="space-y-3">
        @for (ex of examples(); track $index; let i = $index) {
          <div class="rounded-md border border-line p-3">
            <div class="flex items-start gap-2">
              <mf-input
                class="flex-1"
                [ariaLabel]="'Example ' + (i + 1) + ' description'"
                placeholder="e.g. Fill-ups of bike 1 since June"
                [value]="ex.description ?? ''"
                (valueChange)="patchExample(i, { description: $event || null })"
              />
              <button
                mfIconButton
                icon="trash"
                variant="danger"
                label="Remove example"
                type="button"
                (click)="removeExample(i)"
              ></button>
            </div>
            <mf-json-field
              class="mt-2"
              expect="object"
              [rows]="4"
              [value]="ex.input ?? {}"
              (valueChange)="patchExample(i, { input: asObject($event) })"
              hint="Arguments, as JSON."
            />
          </div>
        } @empty {
          <p class="text-[13px] text-fg-muted">
            No examples yet. One or two good examples noticeably improve how models call a tool.
          </p>
        }
      </div>
    </mf-card>

    <mf-card
      title="Tests"
      icon="test-tube"
      description="Generated into the project’s test suite. Integrations are mocked, so tests run without real credentials."
    >
      <button cardActions mfButton size="sm" icon="plus" type="button" (click)="addTest()">
        Add test
      </button>
      <div class="space-y-3">
        @for (test of tests(); track $index; let i = $index) {
          <div class="rounded-md border border-line p-3">
            <div class="flex flex-wrap items-start gap-3">
              <mf-input
                class="min-w-48 flex-1"
                [mono]="true"
                [ariaLabel]="'Test ' + (i + 1) + ' name'"
                placeholder="returns_rows"
                [value]="test.name"
                (valueChange)="patchTest(i, { name: $event })"
              />
              <mf-switch
                class="mt-2"
                [checked]="!!test.expectError"
                (checkedChange)="patchTest(i, { expectError: $event })"
                >Expect an error</mf-switch
              >
              <button
                mfIconButton
                icon="trash"
                variant="danger"
                label="Remove test"
                type="button"
                (click)="removeTest(i)"
              ></button>
            </div>
            <div class="mt-3 grid gap-3 lg:grid-cols-3">
              <mf-json-field
                label="Input"
                expect="object"
                [rows]="5"
                [value]="test.input ?? {}"
                (valueChange)="patchTest(i, { input: asObject($event) })"
              />
              <mf-json-field
                label="Mock"
                [optional]="true"
                expect="object"
                [rows]="5"
                [value]="test.mock ?? null"
                (valueChange)="patchTest(i, { mock: asObjectOrNull($event) })"
                [hint]="mockHint()"
              />
              <mf-json-field
                label="Expect"
                [optional]="true"
                expect="object"
                [rows]="5"
                [value]="test.expect ?? null"
                (valueChange)="patchTest(i, { expect: asObjectOrNull($event) })"
                hint='Subset the result must contain, e.g. { "result": [{ "id": 1 }] }'
              />
            </div>
          </div>
        } @empty {
          <p class="text-[13px] text-fg-muted">
            No tests yet. Add at least one per tool so regressions show up before deployment.
          </p>
        }
      </div>
      @if (error()) {
        <p class="mf-field-error">{{ error() }}</p>
      }
    </mf-card>
  `,
})
export class ToolExamplesEditorComponent {
  readonly examples = model<ToolExample[]>([]);
  readonly tests = model<ToolTestCase[]>([]);
  readonly handlerType = input<HandlerType>('static');
  readonly inputSchema = input<SchemaNode | null>(null);
  readonly error = input<string | null | undefined>(null);

  protected readonly mockHint = computed(
    () => MOCK_HINTS[this.handlerType()] ?? 'Static and code handlers run for real; leave empty.',
  );

  protected asObject(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  protected asObjectOrNull(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  }

  protected addExample(): void {
    this.examples.update((list) => [...list, { description: null, input: this.sampleInput() }]);
  }

  protected patchExample(index: number, changes: Partial<ToolExample>): void {
    this.examples.update((list) => list.map((ex, i) => (i === index ? { ...ex, ...changes } : ex)));
  }

  protected removeExample(index: number): void {
    this.examples.update((list) => list.filter((_, i) => i !== index));
  }

  protected addTest(): void {
    const existing = new Set(this.tests().map((t) => t.name));
    let n = this.tests().length + 1;
    while (existing.has(`case_${n}`)) n++;
    this.tests.update((list) => [
      ...list,
      { name: `case_${n}`, input: this.sampleInput(), mock: null, expect: null },
    ]);
  }

  protected patchTest(index: number, changes: Partial<ToolTestCase>): void {
    this.tests.update((list) => list.map((t, i) => (i === index ? { ...t, ...changes } : t)));
  }

  protected removeTest(index: number): void {
    this.tests.update((list) => list.filter((_, i) => i !== index));
  }

  private sampleInput(): Record<string, unknown> {
    const schema = this.inputSchema();
    if (!schema) return {};
    const sample = exampleValue(schema as unknown as JsonSchema);
    return sample && typeof sample === 'object' && !Array.isArray(sample)
      ? (sample as Record<string, unknown>)
      : {};
  }
}
