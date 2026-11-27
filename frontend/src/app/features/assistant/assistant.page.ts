import {
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ApiError } from '../../core/api/api-error';
import { AiApi } from '../../core/api/ai.api';
import { ProjectsApi } from '../../core/api/projects.api';
import { ToolsApi } from '../../core/api/tools.api';
import { OrgContextService } from '../../core/context/org-context.service';
import { ProjectContextService } from '../../core/context/project-context.service';
import type { AiAssistRequest, AiProviderId, ChatMessage } from '../../core/models/api';
import { formatRelative } from '../../core/util/format';
import { ProviderPickerComponent } from '../../shared/ai/provider-picker';
import { MarkdownComponent } from '../../shared/markdown/markdown';
import { BadgeComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CalloutComponent, CardComponent } from '../../shared/ui/card';
import { CopyButtonComponent } from '../../shared/ui/copy-button';
import { JsonFieldComponent } from '../../shared/ui/form/json-field';
import { SelectComponent, type SelectOption } from '../../shared/ui/form/select';
import { TextareaComponent } from '../../shared/ui/form/textarea';
import { IconComponent } from '../../shared/ui/icon/icon';
import { KbdComponent } from '../../shared/ui/misc';
import { PageHeaderComponent } from '../../shared/ui/page-header';
import { AssistReplyDataComponent } from './assist-reply-data';
import { ASSIST_PRESETS, presetFor, type AssistPreset } from './assist-tasks';
import { AssistantSessionService, type ChatEntry } from './assistant-session.service';

/** `/assistant?project=&task=&tool=` — task-oriented AI help with apply-to-project actions. */
@Component({
  selector: 'mf-assistant-page',
  imports: [
    ProviderPickerComponent,
    MarkdownComponent,
    BadgeComponent,
    ButtonComponent,
    CalloutComponent,
    CardComponent,
    CopyButtonComponent,
    JsonFieldComponent,
    SelectComponent,
    TextareaComponent,
    IconComponent,
    KbdComponent,
    PageHeaderComponent,
    AssistReplyDataComponent,
  ],
  template: `
    <div class="mf-page">
      <mf-page-header
        title="AI Assistant"
        icon="sparkles"
        description="Generate tools and schemas, review a project, explain errors and write docs. Suggestions are drafts: nothing changes until you apply it."
      >
        <button
          headerActions
          mfButton
          size="sm"
          variant="ghost"
          icon="square-pen"
          type="button"
          [disabled]="!session.entries().length || busy()"
          (click)="session.clear()"
        >
          New conversation
        </button>
      </mf-page-header>

      <div class="mt-6 grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        <aside class="min-w-0 space-y-4" aria-label="Assistant settings">
          <mf-card title="Task" icon="list-checks" [padded]="false">
            <ul class="max-h-[360px] overflow-y-auto py-1 lg:max-h-none" data-testid="assist-tasks">
              @for (p of presets; track p.task) {
                <li>
                  <button
                    type="button"
                    class="flex w-full items-start gap-2.5 px-4 py-2 text-left transition-colors"
                    [class]="p.task === preset().task ? 'bg-accent/10' : 'hover:bg-elevated/60'"
                    [attr.aria-pressed]="p.task === preset().task"
                    (click)="task.set(p.task)"
                  >
                    <mf-icon
                      [name]="p.icon"
                      class="mt-0.5 size-4 shrink-0"
                      [class]="p.task === preset().task ? 'text-accent-text' : 'text-fg-subtle'"
                    />
                    <span class="min-w-0">
                      <span class="block text-[13px] font-medium text-fg">{{ p.label }}</span>
                      <span class="block text-2xs leading-snug text-fg-subtle">{{
                        p.description
                      }}</span>
                    </span>
                  </button>
                </li>
              }
            </ul>
          </mf-card>

          <mf-card title="Context" icon="layers">
            <div class="space-y-4">
              <mf-select
                label="Project"
                [options]="projectOptions()"
                [(value)]="projectId"
                placeholder="No project"
                hint="The project’s manifest is sent along."
                data-testid="assist-project"
              />
              <mf-select
                label="Tool"
                [options]="toolOptions()"
                [(value)]="toolName"
                placeholder="No tool"
                [disabled]="!projectId()"
                [hint]="preset().usesTool ? 'This task works best with a tool selected.' : null"
                data-testid="assist-tool-select"
              />
              @if (preset().context?.includes('code')) {
                <mf-textarea
                  label="Code"
                  [optional]="true"
                  [mono]="true"
                  [rows]="6"
                  [(value)]="code"
                  placeholder="Paste a handler, SQL statement or manifest snippet"
                />
              }
              @if (preset().context?.includes('error')) {
                <mf-textarea
                  label="Error"
                  [optional]="true"
                  [mono]="true"
                  [rows]="5"
                  [(value)]="errorText"
                  placeholder="Paste the error message or stack trace"
                />
              }
              @if (preset().context?.includes('schema')) {
                <mf-json-field
                  label="Current schema"
                  [optional]="true"
                  expect="object"
                  [rows]="5"
                  [(value)]="schema"
                  hint="Leave empty to start from scratch."
                />
              }
            </div>
          </mf-card>

          <mf-card title="Model" icon="cpu">
            <mf-provider-picker
              class="lg:grid-cols-1"
              [(provider)]="provider"
              [(modelName)]="model"
            />
          </mf-card>

          <mf-card title="History" icon="history" [padded]="false">
            @if (history.hasValue() && history.value().items.length) {
              <ul class="max-h-64 divide-y divide-line overflow-y-auto">
                @for (g of history.value().items; track g.id) {
                  <li>
                    <button
                      type="button"
                      class="block w-full px-4 py-2 text-left hover:bg-elevated/50"
                      (click)="reuse(g.input)"
                      [title]="'Reuse this prompt'"
                    >
                      <span class="flex items-center gap-2">
                        <span class="min-w-0 flex-1 truncate text-xs text-fg">{{
                          g.kind.replace('assist:', '').replace('_', ' ')
                        }}</span>
                        @if (g.status === 'ERROR') {
                          <mf-badge tone="danger">failed</mf-badge>
                        }
                        <span class="shrink-0 text-2xs text-fg-subtle">{{
                          relative(g.createdAt)
                        }}</span>
                      </span>
                      <span class="line-clamp-1 block text-2xs text-fg-subtle">{{ g.input }}</span>
                    </button>
                  </li>
                }
              </ul>
            } @else if (history.error()) {
              <p class="px-4 py-3 text-xs text-fg-subtle">History is unavailable right now.</p>
            } @else if (history.hasValue()) {
              <p class="px-4 py-3 text-xs text-fg-subtle">Your AI requests appear here.</p>
            } @else {
              <p class="px-4 py-3 text-xs text-fg-subtle">Loading…</p>
            }
          </mf-card>
        </aside>

        <section
          class="mf-card flex min-h-[560px] min-w-0 flex-col lg:h-[calc(100vh-11rem)]"
          aria-label="Conversation"
        >
          <div
            #thread
            class="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 sm:p-6"
            data-testid="assist-thread"
            aria-live="polite"
          >
            @for (e of session.entries(); track e.id) {
              @switch (e.role) {
                @case ('user') {
                  <div class="flex justify-end">
                    <div
                      class="max-w-[85%] rounded-2xl rounded-br-md bg-accent/14 px-4 py-2.5 text-[13px] whitespace-pre-wrap text-fg"
                      [textContent]="e.content"
                    ></div>
                  </div>
                }
                @case ('assistant') {
                  <article class="flex gap-3">
                    <span
                      class="grid size-7 shrink-0 place-items-center rounded-full bg-accent/15 text-accent-text"
                      ><mf-icon name="sparkles" class="size-3.5"
                    /></span>
                    <div class="min-w-0 flex-1 space-y-3">
                      <mf-markdown [source]="e.content" />
                      <mf-assist-reply-data [entry]="e" />
                      <p class="flex items-center gap-2 text-2xs text-fg-subtle">
                        <span>{{ e.provider }} · {{ e.model }}</span>
                        <mf-copy-button [text]="e.content" label="Copy reply" size="xs" />
                      </p>
                    </div>
                  </article>
                }
                @case ('error') {
                  <mf-callout tone="danger" title="The assistant couldn’t answer">{{
                    e.content
                  }}</mf-callout>
                }
              }
            } @empty {
              <div
                class="mx-auto flex h-full max-w-md flex-col items-center justify-center py-10 text-center"
              >
                <span
                  class="mb-3 grid size-11 place-items-center rounded-xl bg-accent/12 text-accent-text"
                  ><mf-icon [name]="preset().icon" class="size-5"
                /></span>
                <h2 class="text-[15px] font-semibold text-fg">{{ preset().label }}</h2>
                <p class="mt-1 text-[13px] text-fg-muted">{{ preset().description }}</p>
                @if (preset().usesProject && !projectId()) {
                  <p class="mt-3 text-xs text-warning">Select a project for context.</p>
                }
                @if (preset().defaultPrompt) {
                  <button
                    mfButton
                    class="mt-4"
                    size="sm"
                    icon="sparkles"
                    type="button"
                    [disabled]="busy()"
                    (click)="send(preset().defaultPrompt!)"
                  >
                    Run “{{ preset().label }}”
                  </button>
                }
              </div>
            }
            @if (busy()) {
              <div class="flex items-center gap-3 text-xs text-fg-muted" role="status">
                <span
                  class="grid size-7 place-items-center rounded-full bg-accent/15 text-accent-text"
                  ><mf-icon name="loader" class="size-3.5 animate-spin"
                /></span>
                Thinking…
              </div>
            }
          </div>

          <form class="border-t border-line p-3 sm:p-4" (submit)="$event.preventDefault(); send()">
            @if (rateLimited(); as seconds) {
              <p class="mb-2 text-xs text-warning">
                Rate limit reached (30 requests per minute). Try again in {{ seconds }} s.
              </p>
            }
            <div class="flex items-end gap-2">
              <mf-textarea
                class="flex-1"
                [ariaLabel]="'Message for: ' + preset().label"
                [rows]="2"
                [(value)]="draft"
                [placeholder]="preset().placeholder"
                (ctrlEnter)="send()"
                data-testid="assist-input"
              />
              <button
                mfButton
                variant="primary"
                icon="send"
                type="submit"
                [loading]="busy()"
                [disabled]="!draft().trim() && !preset().defaultPrompt"
                data-testid="assist-send"
              >
                Send
              </button>
            </div>
            <p class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-fg-subtle">
              <span><mf-kbd>Ctrl</mf-kbd> + <mf-kbd>Enter</mf-kbd> to send</span>
              <span>Task: {{ preset().label }}{{ toolName() ? ' · ' + toolName() : '' }}</span>
              <span>Secrets are never sent to the model.</span>
            </p>
          </form>
        </section>
      </div>
    </div>
  `,
})
export class AssistantPage {
  private readonly ai = inject(AiApi);
  private readonly projectsApi = inject(ProjectsApi);
  private readonly toolsApi = inject(ToolsApi);
  private readonly org = inject(OrgContextService);
  private readonly context = inject(ProjectContextService);
  protected readonly session = inject(AssistantSessionService);

  readonly project = input<string | undefined>();
  readonly taskParam = input<string | undefined>(undefined, { alias: 'task' });
  readonly tool = input<string | undefined>();

  protected readonly presets = ASSIST_PRESETS;
  protected readonly task = linkedSignal<string>(() => presetFor(this.taskParam()).task);
  protected readonly preset = computed<AssistPreset>(() => presetFor(this.task()));
  protected readonly projectId = linkedSignal<string>(
    () => this.project() ?? this.context.projectId() ?? '',
  );
  protected readonly toolName = linkedSignal<string, string>({
    source: this.projectId,
    computation: (_project, previous) => (previous ? '' : untracked(() => this.tool() ?? '')),
  });
  protected readonly code = signal('');
  protected readonly errorText = signal('');
  protected readonly schema = signal<unknown>(null);
  protected readonly draft = signal('');
  protected readonly provider = this.session.provider;
  protected readonly model = this.session.model;
  protected readonly busy = signal(false);
  protected readonly rateLimited = signal<number | null>(null);

  private readonly thread = viewChild<ElementRef<HTMLElement>>('thread');
  private cooldown: ReturnType<typeof setInterval> | undefined;

  private readonly projects = rxResource({
    params: () => ({ organizationId: this.org.currentId() ?? undefined }),
    stream: ({ params }) =>
      this.projectsApi.list({
        organizationId: params.organizationId,
        size: 100,
        sort: 'name,asc',
        status: 'ACTIVE',
      }),
  });
  protected readonly projectOptions = computed<SelectOption<string>[]>(() => {
    const items = this.projects.hasValue() ? this.projects.value().items : [];
    const options = items.map((p) => ({ value: p.id, label: p.name }));
    const current = this.context.current();
    if (current && !options.some((o) => o.value === current.id))
      options.unshift({ value: current.id, label: current.name });
    return options;
  });
  private readonly tools = rxResource({
    params: () => this.projectId() || undefined,
    stream: ({ params }) => this.toolsApi.list(params),
  });
  protected readonly toolOptions = computed<SelectOption<string>[]>(() =>
    this.tools.hasValue()
      ? this.tools
          .value()
          .map((t) => ({ value: t.name, label: t.title ? `${t.name} — ${t.title}` : t.name }))
      : [],
  );
  protected readonly history = rxResource({
    params: () => ({
      projectId: this.projectId() || undefined,
      count: this.session.entries().length,
    }),
    stream: ({ params }) => this.ai.history({ projectId: params.projectId, size: 10 }),
  });

  protected readonly relative = (iso: string) => formatRelative(iso);

  constructor() {
    inject(DestroyRef).onDestroy(() => clearInterval(this.cooldown));
    afterRenderEffect(() => {
      const count = this.session.entries().length + (this.busy() ? 1 : 0);
      const el = this.thread()?.nativeElement;
      if (el && count) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    });
  }

  protected reuse(input: string): void {
    const text = input.replace(/^user:\s*/i, '').split(/\n\n(?:assistant|user):/)[0];
    this.draft.set(text);
  }

  protected send(text?: string): void {
    if (this.busy()) return;
    const preset = this.preset();
    const content = (text ?? this.draft()).trim() || preset.defaultPrompt || '';
    if (!content) return;

    const projectId = this.projectId() || undefined;
    const toolName = this.toolName() || undefined;
    const history: ChatMessage[] = this.session
      .entries()
      .filter(
        (e): e is ChatEntry & { role: 'user' | 'assistant' } =>
          e.role === 'user' || e.role === 'assistant',
      )
      .map((e) => ({ role: e.role, content: e.content }));
    const context: NonNullable<AiAssistRequest['context']> = {};
    if (preset.context?.includes('code') && this.code().trim()) context.code = this.code();
    if (preset.context?.includes('error') && this.errorText().trim())
      context.error = this.errorText();
    if (preset.context?.includes('schema') && this.schema()) context.schema = this.schema();

    const body: AiAssistRequest = {
      task: preset.task,
      messages: [...history, { role: 'user', content }],
      projectId,
      toolName,
      ...(Object.keys(context).length ? { context } : {}),
      ...(this.provider() ? { provider: this.provider() as AiProviderId } : {}),
      ...(this.model() && this.provider() !== 'offline' ? { model: this.model() } : {}),
    };

    this.session.add({ role: 'user', content, task: preset.task, projectId, toolName });
    this.draft.set('');
    this.busy.set(true);
    this.rateLimited.set(null);
    this.ai.assist(body).subscribe({
      next: (reply) => {
        this.busy.set(false);
        this.session.add({
          role: 'assistant',
          content: reply.reply,
          task: preset.task,
          projectId,
          toolName,
          data: reply.data,
          provider: reply.provider,
          model: reply.model,
          generationId: reply.generationId,
        });
      },
      error: (err: unknown) => {
        this.busy.set(false);
        const e = ApiError.from(err);
        if (e.status === 429) this.startCooldown(e.retryAfterSeconds ?? 60);
        this.session.add({
          role: 'error',
          content: e.detail ?? e.title,
          task: preset.task,
          projectId,
          toolName,
        });
      },
    });
  }

  private startCooldown(seconds: number): void {
    clearInterval(this.cooldown);
    this.rateLimited.set(seconds);
    this.cooldown = setInterval(() => {
      const left = (this.rateLimited() ?? 1) - 1;
      this.rateLimited.set(left > 0 ? left : null);
      if (left <= 0) clearInterval(this.cooldown);
    }, 1000);
  }
}
