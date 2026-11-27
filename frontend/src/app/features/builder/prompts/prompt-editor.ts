import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, computed, inject, signal } from '@angular/core';
import { ApiError } from '../../../core/api/api-error';
import { PromptsApi } from '../../../core/api/resources.api';
import type { Prompt } from '../../../core/models/api';
import type { PromptArgument, PromptMessage, PromptSpec } from '../../../core/models/manifest';
import { ToastService } from '../../../core/notify/toast.service';
import { stableStringify } from '../../../core/util/json';
import { ButtonComponent } from '../../../shared/ui/button';
import { CalloutComponent } from '../../../shared/ui/card';
import { DrawerLayoutComponent } from '../../../shared/ui/dialog/dialog-layout';
import { guardDialogClose } from '../../../shared/ui/dialog/guarded-close';
import { CheckboxComponent, SwitchComponent } from '../../../shared/ui/form/checkbox';
import { InputComponent } from '../../../shared/ui/form/input';
import { SelectComponent, type SelectOption } from '../../../shared/ui/form/select';
import { TextareaComponent } from '../../../shared/ui/form/textarea';
import { IconButtonComponent } from '../../../shared/ui/icon-button';
import { TOOL_NAME_PATTERN } from '../../tools/editor/tool-draft';

export interface PromptEditorData {
  projectId: string;
  prompt: Prompt | null;
  canEdit: boolean;
}

interface PromptDraft {
  name: string;
  title: string;
  description: string;
  enabled: boolean;
  arguments: PromptArgument[];
  messages: PromptMessage[];
}

const ROLES: SelectOption<'user' | 'assistant'>[] = [
  { value: 'user', label: 'User' },
  { value: 'assistant', label: 'Assistant' },
];

function toDraft(spec: PromptSpec | null): PromptDraft {
  return {
    name: spec?.name ?? '',
    title: spec?.title ?? '',
    description: spec?.description ?? '',
    enabled: spec?.enabled ?? true,
    arguments: structuredClone(spec?.arguments ?? []),
    messages: structuredClone(
      spec?.messages?.length ? spec.messages : [{ role: 'user', content: '' }],
    ),
  };
}

function toSpec(d: PromptDraft): PromptSpec {
  const spec: PromptSpec = {
    name: d.name.trim(),
    description: d.description.trim(),
    enabled: d.enabled,
    arguments: d.arguments.map((a) => ({
      name: a.name.trim(),
      description: a.description?.trim() || null,
      required: !!a.required,
    })),
    messages: d.messages.map((m) => ({ role: m.role ?? 'user', content: m.content })),
  };
  if (d.title.trim()) spec.title = d.title.trim();
  return spec;
}

/** Renders `{arg}` placeholders with the sample values (for the preview only). */
export function renderPrompt(content: string, values: Record<string, string>): string {
  return content.replace(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g, (match, name: string) =>
    values[name] ? values[name] : match,
  );
}

/** Drawer to create or edit a prompt template users can pick in their client. */
@Component({
  selector: 'mf-prompt-editor',
  imports: [
    DrawerLayoutComponent,
    ButtonComponent,
    CalloutComponent,
    CheckboxComponent,
    SwitchComponent,
    InputComponent,
    SelectComponent,
    TextareaComponent,
    IconButtonComponent,
  ],
  template: `
    @let d = draft();
    <mf-drawer
      [title]="data.prompt ? data.prompt.name : 'New prompt'"
      description="A reusable message template users pick in their client, filled in with arguments."
      [canClose]="canClose"
    >
      <div class="space-y-5">
        @if (error(); as e) {
          <mf-callout tone="danger" [title]="e.title">{{ e.detail }}</mf-callout>
        }
        <div class="grid gap-4 sm:grid-cols-2">
          <mf-input
            label="Name"
            [mono]="true"
            [required]="true"
            [value]="d.name"
            (valueChange)="patch({ name: $event })"
            [error]="shown().name"
            placeholder="monthly_report"
            data-testid="prompt-name"
          />
          <mf-input
            label="Title"
            [optional]="true"
            [value]="d.title"
            (valueChange)="patch({ title: $event })"
            placeholder="Monthly report"
          />
          <mf-textarea
            class="sm:col-span-2"
            label="Description"
            [rows]="2"
            [value]="d.description"
            (valueChange)="patch({ description: $event })"
            placeholder="Draft a monthly cost and efficiency report for a bike."
          />
          <mf-switch
            class="sm:col-span-2"
            [checked]="d.enabled"
            (checkedChange)="patch({ enabled: $event })"
            description="Disabled prompts are left out of generated servers."
            >Enabled</mf-switch
          >
        </div>

        <section>
          <div class="mb-2 flex items-center justify-between">
            <h3 class="mf-section-title">Arguments</h3>
            <button
              mfButton
              size="xs"
              variant="ghost"
              icon="plus"
              type="button"
              (click)="addArgument()"
            >
              Add argument
            </button>
          </div>
          <div class="space-y-2">
            @for (arg of d.arguments; track $index; let i = $index) {
              <div
                class="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto_auto] items-center gap-2"
              >
                <input
                  class="mf-input mf-input-mono"
                  placeholder="bike_id"
                  [attr.aria-label]="'Argument ' + (i + 1) + ' name'"
                  [value]="arg.name"
                  (input)="patchArgument(i, { name: $any($event.target).value })"
                />
                <input
                  class="mf-input"
                  placeholder="What the user should enter"
                  [attr.aria-label]="'Argument ' + (i + 1) + ' description'"
                  [value]="arg.description ?? ''"
                  (input)="patchArgument(i, { description: $any($event.target).value })"
                />
                <mf-checkbox
                  [checked]="!!arg.required"
                  (checkedChange)="patchArgument(i, { required: $event })"
                  ><span class="text-xs">Required</span></mf-checkbox
                >
                <button
                  mfIconButton
                  icon="trash"
                  variant="danger"
                  label="Remove argument"
                  type="button"
                  (click)="removeArgument(i)"
                ></button>
              </div>
            } @empty {
              <p class="text-xs text-fg-subtle">No arguments — the prompt is used as written.</p>
            }
          </div>
          @if (shown().arguments) {
            <p class="mf-field-error">{{ shown().arguments }}</p>
          }
        </section>

        <section>
          <div class="mb-2 flex items-center justify-between">
            <h3 class="mf-section-title">Messages</h3>
            <button
              mfButton
              size="xs"
              variant="ghost"
              icon="plus"
              type="button"
              (click)="addMessage()"
            >
              Add message
            </button>
          </div>
          <div class="space-y-3">
            @for (msg of d.messages; track $index; let i = $index) {
              <div class="rounded-md border border-line p-3">
                <div class="mb-2 flex items-center gap-2">
                  <mf-select
                    class="w-36"
                    size="sm"
                    [ariaLabel]="'Message ' + (i + 1) + ' role'"
                    [options]="roles"
                    [value]="msg.role ?? 'user'"
                    (valueChange)="patchMessage(i, { role: $event || 'user' })"
                  />
                  <span class="flex-1"></span>
                  <button
                    mfIconButton
                    icon="trash"
                    variant="danger"
                    label="Remove message"
                    type="button"
                    [disabled]="d.messages.length === 1"
                    (click)="removeMessage(i)"
                  ></button>
                </div>
                <mf-textarea
                  [rows]="4"
                  [mono]="true"
                  [ariaLabel]="'Message ' + (i + 1) + ' content'"
                  [value]="msg.content"
                  (valueChange)="patchMessage(i, { content: $event })"
                  placeholder="Write a short report for bike {bike_id} covering fuel, mileage and service costs."
                />
              </div>
            }
          </div>
          @if (shown().messages) {
            <p class="mf-field-error">{{ shown().messages }}</p>
          }
          @if (unknownPlaceholders().length) {
            <mf-callout tone="warning" class="mt-3"
              >Messages reference {{ unknownPlaceholders().join(', ') }}, which
              {{
                unknownPlaceholders().length === 1 ? 'is not an argument' : 'are not arguments'
              }}.</mf-callout
            >
          }
        </section>

        @if (d.arguments.length) {
          <section class="rounded-lg border border-line bg-elevated/40 p-3">
            <h3 class="mf-section-title mb-2">Preview</h3>
            <div class="mb-3 grid gap-2 sm:grid-cols-2">
              @for (arg of d.arguments; track $index) {
                @if (arg.name.trim()) {
                  <mf-input
                    [label]="arg.name"
                    [value]="sample()[arg.name] ?? ''"
                    (valueChange)="setSample(arg.name, $event)"
                    placeholder="Sample value"
                  />
                }
              }
            </div>
            @for (msg of d.messages; track $index) {
              <div class="mb-2 last:mb-0">
                <p class="mf-overline mb-0.5">{{ msg.role ?? 'user' }}</p>
                <p class="text-[13px] whitespace-pre-wrap text-fg">{{ render(msg.content) }}</p>
              </div>
            }
          </section>
        }
      </div>
      <ng-container drawerFooter>
        <button mfButton variant="ghost" type="button" (click)="cancel()">Cancel</button>
        <button
          mfButton
          variant="primary"
          icon="save"
          type="button"
          [loading]="saving()"
          [disabled]="!data.canEdit || (!!data.prompt && !dirty())"
          (click)="save()"
          data-testid="save-prompt"
        >
          {{ data.prompt ? 'Save prompt' : 'Create prompt' }}
        </button>
      </ng-container>
    </mf-drawer>
  `,
})
export class PromptEditorComponent {
  protected readonly data = inject<PromptEditorData>(DIALOG_DATA);
  private readonly ref = inject<DialogRef<Prompt>>(DialogRef);
  private readonly api = inject(PromptsApi);
  private readonly toast = inject(ToastService);

  protected readonly roles = ROLES;
  private readonly baseline = toDraft(this.data.prompt?.spec ?? null);
  protected readonly draft = signal<PromptDraft>(structuredClone(this.baseline));
  protected readonly dirty = computed(
    () => stableStringify(toSpec(this.draft())) !== stableStringify(toSpec(this.baseline)),
  );
  protected readonly sample = signal<Record<string, string>>({});
  protected readonly attempted = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<ApiError | null>(null);
  protected readonly canClose = guardDialogClose(() => this.dirty());

  private readonly errors = computed(() => {
    const d = this.draft();
    const out: Partial<Record<'name' | 'arguments' | 'messages', string>> = {};
    if (!TOOL_NAME_PATTERN.test(d.name.trim()))
      out.name = 'Lowercase letters, digits and underscores, starting with a letter.';
    const names = d.arguments.map((a) => a.name.trim());
    if (names.some((n) => !TOOL_NAME_PATTERN.test(n)))
      out.arguments = 'Argument names use lowercase letters, digits and underscores.';
    else if (new Set(names).size !== names.length) out.arguments = 'Argument names must be unique.';
    if (d.messages.some((m) => !m.content.trim())) out.messages = 'Every message needs content.';
    return out;
  });
  protected readonly shown = computed(() => (this.attempted() ? this.errors() : {}));
  protected readonly unknownPlaceholders = computed(() => {
    const args = new Set(this.draft().arguments.map((a) => a.name.trim()));
    const used = new Set<string>();
    for (const m of this.draft().messages)
      for (const match of m.content.matchAll(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g)) used.add(match[1]);
    return [...used].filter((u) => !args.has(u));
  });

  protected render(content: string): string {
    return renderPrompt(content, this.sample());
  }

  protected setSample(name: string, value: string): void {
    this.sample.update((s) => ({ ...s, [name]: value }));
  }

  protected patch(changes: Partial<PromptDraft>): void {
    this.draft.update((d) => ({ ...d, ...changes }));
    this.error.set(null);
  }

  protected addArgument(): void {
    this.patch({
      arguments: [...this.draft().arguments, { name: '', description: '', required: false }],
    });
  }

  protected patchArgument(index: number, changes: Partial<PromptArgument>): void {
    this.patch({
      arguments: this.draft().arguments.map((a, i) => (i === index ? { ...a, ...changes } : a)),
    });
  }

  protected removeArgument(index: number): void {
    this.patch({ arguments: this.draft().arguments.filter((_, i) => i !== index) });
  }

  protected addMessage(): void {
    const last = this.draft().messages.at(-1)?.role ?? 'assistant';
    this.patch({
      messages: [
        ...this.draft().messages,
        { role: last === 'user' ? 'assistant' : 'user', content: '' },
      ],
    });
  }

  protected patchMessage(index: number, changes: Partial<PromptMessage>): void {
    this.patch({
      messages: this.draft().messages.map((m, i) => (i === index ? { ...m, ...changes } : m)),
    });
  }

  protected removeMessage(index: number): void {
    this.patch({ messages: this.draft().messages.filter((_, i) => i !== index) });
  }

  protected async cancel(): Promise<void> {
    if (await this.canClose()) this.ref.close();
  }

  protected save(): void {
    this.attempted.set(true);
    if (Object.keys(this.errors()).length) return;
    const spec = toSpec(this.draft());
    const existing = this.data.prompt;
    this.saving.set(true);
    const request = existing
      ? this.api.update(this.data.projectId, existing.id, spec)
      : this.api.create(this.data.projectId, spec);
    request.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.toast.success(existing ? 'Prompt saved' : 'Prompt created');
        this.ref.close(saved);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.error.set(ApiError.from(err));
      },
    });
  }
}
