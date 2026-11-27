import {
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type { Observable } from 'rxjs';
import { ApiError } from '../../core/api/api-error';
import { PlaygroundApi } from '../../core/api/playground.api';
import type {
  Catalog,
  ExecutionResult,
  McpPrompt,
  McpResource,
  McpResourceTemplate,
  McpTool,
} from '../../core/models/api';
import { prettyJson } from '../../core/util/json';
import { ExecutionResultComponent } from '../../shared/mcp/execution-result';
import type { JsonSchema } from '../../shared/schema/validator';
import { SchemaFormComponent } from '../../shared/schema/schema-form.component';
import { BadgeComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CalloutComponent } from '../../shared/ui/card';
import { CodeBlockComponent } from '../../shared/ui/code/code-block';
import { InputComponent } from '../../shared/ui/form/input';
import { EmptyStateComponent } from '../../shared/ui/states';
import type { CatalogSelection } from './catalog-list';

type Target =
  | { kind: 'tool'; tool: McpTool }
  | { kind: 'resource'; resource: McpResource }
  | { kind: 'template'; template: McpResourceTemplate; variables: string[] }
  | { kind: 'prompt'; prompt: McpPrompt };

const HINTS: {
  key: string;
  label: string;
  when: boolean;
  tone: 'info' | 'warning' | 'danger' | 'neutral';
}[] = [
  { key: 'readOnlyHint', label: 'read-only', when: true, tone: 'info' },
  { key: 'destructiveHint', label: 'destructive', when: true, tone: 'danger' },
  { key: 'idempotentHint', label: 'idempotent', when: true, tone: 'neutral' },
  { key: 'openWorldHint', label: 'calls external systems', when: true, tone: 'neutral' },
];

/** RFC 6570 variable names of a URI template (`{id}`, `{+path}`, `{?a,b}`). */
export function templateVariables(template: string): string[] {
  const names = new Set<string>();
  for (const match of template.matchAll(/\{([+#./;?&]?)([^}]+)\}/g)) {
    for (const part of match[2].split(',')) names.add(part.replace(/[*]|:\d+$/g, '').trim());
  }
  return [...names].filter(Boolean);
}

/** Expands simple, reserved and query expressions; values are percent-encoded. */
export function expandTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{([+#./;?&]?)([^}]+)\}/g, (_, operator: string, list: string) => {
    const names = list.split(',').map((n) => n.replace(/[*]|:\d+$/g, '').trim());
    const present = names.filter((n) => values[n] !== undefined && values[n] !== '');
    const encode = (v: string) =>
      operator === '+' || operator === '#' ? encodeURI(v) : encodeURIComponent(v);
    if (operator === '?' || operator === '&') {
      if (!present.length) return '';
      return operator + present.map((n) => `${n}=${encodeURIComponent(values[n])}`).join('&');
    }
    const joined = present.map((n) => encode(values[n])).join(',');
    return operator === '#' && joined
      ? `#${joined}`
      : operator === '.' || operator === '/'
        ? joined
          ? operator + joined
          : ''
        : joined;
  });
}

/** Calls the selected tool, resource or prompt of a playground session. */
@Component({
  selector: 'mf-invoke-panel',
  imports: [
    ExecutionResultComponent,
    SchemaFormComponent,
    BadgeComponent,
    ButtonComponent,
    CalloutComponent,
    CodeBlockComponent,
    InputComponent,
    EmptyStateComponent,
  ],
  host: { class: 'block' },
  template: `
    @if (target(); as t) {
      @switch (t.kind) {
        @case ('tool') {
          <header class="mb-4">
            <div class="flex flex-wrap items-center gap-2">
              <h2 class="font-mono text-[15px] font-semibold text-fg">{{ t.tool.name }}</h2>
              @for (h of hints(); track h.label) {
                <mf-badge [tone]="h.tone">{{ h.label }}</mf-badge>
              }
            </div>
            @if (t.tool.title) {
              <p class="mt-0.5 text-[13px] text-fg">{{ t.tool.title }}</p>
            }
            @if (t.tool.description) {
              <p
                class="mt-1 max-w-3xl text-[13px] leading-relaxed whitespace-pre-line text-fg-muted"
              >
                {{ t.tool.description }}
              </p>
            }
          </header>
          <mf-schema-form
            #form
            [schema]="toolSchema()"
            [(value)]="args"
            [showErrors]="attempted()"
            [rawHeight]="220"
          />
          @if (t.tool.outputSchema) {
            <details class="mt-3 text-xs">
              <summary class="cursor-pointer text-fg-muted hover:text-fg">Output schema</summary>
              <mf-code-block
                class="mt-2 block"
                [code]="json(t.tool.outputSchema)"
                language="json"
                [maxHeight]="240"
              />
            </details>
          }
          <div class="mt-4 flex justify-end">
            <button
              mfButton
              variant="primary"
              icon="play"
              type="button"
              [loading]="busy()"
              (click)="callTool(t.tool)"
              data-testid="call-tool"
            >
              Call tool
            </button>
          </div>
        }
        @case ('resource') {
          <header class="mb-4">
            <h2 class="font-mono text-[15px] font-semibold break-all text-fg">
              {{ t.resource.uri }}
            </h2>
            <p class="mt-0.5 text-[13px] text-fg">{{ t.resource.title || t.resource.name }}</p>
            @if (t.resource.description) {
              <p class="mt-1 text-[13px] text-fg-muted">{{ t.resource.description }}</p>
            }
            @if (t.resource.mimeType) {
              <mf-badge class="mt-2" [mono]="true">{{ t.resource.mimeType }}</mf-badge>
            }
          </header>
          <div class="flex justify-end">
            <button
              mfButton
              variant="primary"
              icon="book-open"
              type="button"
              [loading]="busy()"
              (click)="read(t.resource.uri)"
              data-testid="read-resource"
            >
              Read resource
            </button>
          </div>
        }
        @case ('template') {
          <header class="mb-4">
            <h2 class="font-mono text-[15px] font-semibold break-all text-fg">
              {{ t.template.uriTemplate }}
            </h2>
            <p class="mt-0.5 text-[13px] text-fg">{{ t.template.title || t.template.name }}</p>
            @if (t.template.description) {
              <p class="mt-1 text-[13px] text-fg-muted">{{ t.template.description }}</p>
            }
          </header>
          <div class="grid gap-3 sm:grid-cols-2">
            @for (name of t.variables; track name) {
              <mf-input
                [label]="name"
                [mono]="true"
                [value]="vars()[name] ?? ''"
                (valueChange)="setVar(name, $event)"
                [required]="true"
              />
            }
          </div>
          <p class="mt-3 text-xs text-fg-subtle">
            Reads <code class="font-mono text-fg-muted break-all">{{ expandedUri() }}</code>
          </p>
          <div class="mt-4 flex justify-end">
            <button
              mfButton
              variant="primary"
              icon="book-open"
              type="button"
              [loading]="busy()"
              [disabled]="!templateReady()"
              (click)="read(expandedUri())"
              data-testid="read-resource"
            >
              Read resource
            </button>
          </div>
        }
        @case ('prompt') {
          <header class="mb-4">
            <h2 class="font-mono text-[15px] font-semibold text-fg">{{ t.prompt.name }}</h2>
            @if (t.prompt.title) {
              <p class="mt-0.5 text-[13px] text-fg">{{ t.prompt.title }}</p>
            }
            @if (t.prompt.description) {
              <p class="mt-1 text-[13px] text-fg-muted">{{ t.prompt.description }}</p>
            }
          </header>
          @if (t.prompt.arguments?.length) {
            <div class="grid gap-3 sm:grid-cols-2">
              @for (a of t.prompt.arguments; track a.name) {
                <mf-input
                  [label]="a.name"
                  [hint]="a.description ?? ''"
                  [required]="!!a.required"
                  [optional]="!a.required"
                  [value]="vars()[a.name] ?? ''"
                  (valueChange)="setVar(a.name, $event)"
                />
              }
            </div>
          } @else {
            <p class="text-[13px] text-fg-subtle">This prompt takes no arguments.</p>
          }
          <div class="mt-4 flex justify-end">
            <button
              mfButton
              variant="primary"
              icon="message-square"
              type="button"
              [loading]="busy()"
              [disabled]="!promptReady()"
              (click)="getPrompt(t.prompt)"
              data-testid="get-prompt"
            >
              Get prompt
            </button>
          </div>
        }
      }

      @if (error(); as e) {
        <mf-callout class="mt-4" tone="danger" [title]="e.title">{{ e.detail }}</mf-callout>
      }
      @if (result(); as r) {
        <section class="mt-5 border-t border-line pt-4" aria-label="Result">
          <mf-execution-result [result]="r" />
        </section>
      }
    } @else {
      <mf-empty-state
        icon="mouse-pointer-click"
        title="Pick something to try"
        description="Choose a tool, resource or prompt from the catalog. Tool inputs are generated from their JSON Schema."
        [compact]="true"
      />
    }
  `,
})
export class InvokePanelComponent {
  private readonly api = inject(PlaygroundApi);

  readonly sessionId = input.required<string>();
  readonly catalog = input.required<Catalog>();
  readonly selection = input<CatalogSelection | null>(null);
  /** Emitted after every call so the trace refreshes right away. */
  readonly executed = output<void>();
  /** The session expired (30 minutes idle) or was removed on the server. */
  readonly sessionLost = output<ApiError>();

  private readonly form = viewChild<SchemaFormComponent>('form');

  protected readonly target = computed<Target | null>(() => {
    const s = this.selection();
    const c = this.catalog();
    if (!s) return null;
    switch (s.kind) {
      case 'tool': {
        const tool = c.tools.find((t) => t.name === s.key);
        return tool ? { kind: 'tool', tool } : null;
      }
      case 'resource': {
        const resource = c.resources.find((r) => r.uri === s.key);
        return resource ? { kind: 'resource', resource } : null;
      }
      case 'template': {
        const template = c.resourceTemplates.find((r) => r.uriTemplate === s.key);
        return template
          ? { kind: 'template', template, variables: templateVariables(template.uriTemplate) }
          : null;
      }
      case 'prompt': {
        const prompt = c.prompts.find((p) => p.name === s.key);
        return prompt ? { kind: 'prompt', prompt } : null;
      }
    }
  });

  private readonly targetKey = computed(() => {
    const s = this.selection();
    return s ? `${s.kind}:${s.key}` : '';
  });

  protected readonly args = linkedSignal<string, Record<string, unknown>>({
    source: this.targetKey,
    computation: () => ({}),
  });
  protected readonly vars = linkedSignal<string, Record<string, string>>({
    source: this.targetKey,
    computation: () => ({}),
  });
  protected readonly result = linkedSignal<string, ExecutionResult | null>({
    source: this.targetKey,
    computation: () => null,
  });
  protected readonly error = linkedSignal<string, { title: string; detail?: string } | null>({
    source: this.targetKey,
    computation: () => null,
  });
  protected readonly attempted = linkedSignal<string, boolean>({
    source: this.targetKey,
    computation: () => false,
  });
  protected readonly busy = signal(false);

  protected readonly toolSchema = computed<JsonSchema>(() => {
    const t = this.target();
    return (
      t?.kind === 'tool' ? t.tool.inputSchema : { type: 'object', properties: {} }
    ) as JsonSchema;
  });

  protected readonly hints = computed(() => {
    const t = this.target();
    const annotations = t?.kind === 'tool' ? t.tool.annotations : undefined;
    return annotations ? HINTS.filter((h) => annotations[h.key] === h.when) : [];
  });

  protected readonly expandedUri = computed(() => {
    const t = this.target();
    return t?.kind === 'template' ? expandTemplate(t.template.uriTemplate, this.vars()) : '';
  });

  protected readonly templateReady = computed(() => {
    const t = this.target();
    return t?.kind === 'template' && t.variables.every((v) => !!this.vars()[v]?.trim());
  });

  protected readonly promptReady = computed(() => {
    const t = this.target();
    return (
      t?.kind === 'prompt' &&
      (t.prompt.arguments ?? []).every((a) => !a.required || !!this.vars()[a.name]?.trim())
    );
  });

  protected setVar(name: string, value: string): void {
    this.vars.update((current) => ({ ...current, [name]: value }));
  }

  protected callTool(tool: McpTool): void {
    this.attempted.set(true);
    const form = this.form();
    if (form && !form.valid()) return;
    this.run(this.api.callTool(this.sessionId(), tool.name, form?.payload() ?? {}));
  }

  protected read(uri: string): void {
    this.run(this.api.readResource(this.sessionId(), uri));
  }

  protected getPrompt(prompt: McpPrompt): void {
    const values = this.vars();
    const args: Record<string, string> = {};
    for (const a of prompt.arguments ?? []) if (values[a.name]) args[a.name] = values[a.name];
    this.run(this.api.getPrompt(this.sessionId(), prompt.name, args));
  }

  protected json(value: unknown): string {
    return prettyJson(value);
  }

  private run(call: Observable<ExecutionResult>): void {
    const key = this.targetKey();
    this.busy.set(true);
    this.error.set(null);
    call.subscribe({
      next: (result) => {
        this.busy.set(false);
        if (this.targetKey() === key) this.result.set(result);
        this.executed.emit();
      },
      error: (err: unknown) => {
        this.busy.set(false);
        const e = ApiError.from(err);
        this.executed.emit();
        if (e.status === 404 || e.status === 410) {
          this.sessionLost.emit(e);
          return;
        }
        if (this.targetKey() === key) {
          this.result.set(null);
          this.error.set({ title: e.title, detail: e.detail });
        }
      },
    });
  }
}
