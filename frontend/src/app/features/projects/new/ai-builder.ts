import { Component, computed, inject, linkedSignal, signal, viewChild } from '@angular/core';
import { ApiError } from '../../../core/api/api-error';
import { AiApi } from '../../../core/api/ai.api';
import { ProjectsApi } from '../../../core/api/projects.api';
import { OrgContextService } from '../../../core/context/org-context.service';
import type { AiProviderId, AiSpecResponse, Language } from '../../../core/models/api';
import { locatePath, parsePath, toText } from '../../../core/util/manifest-text';
import { ProviderPickerComponent } from '../../../shared/ai/provider-picker';
import { WorkflowStepsComponent } from '../../../shared/ai/workflow-steps';
import { CodeEditorComponent } from '../../../shared/editor/code-editor';
import { MarkdownComponent } from '../../../shared/markdown/markdown';
import { checkManifestText, manifestMarkers } from '../../../shared/schema/manifest-validation';
import { BadgeComponent } from '../../../shared/ui/badge';
import { ButtonComponent } from '../../../shared/ui/button';
import { CalloutComponent, CardComponent } from '../../../shared/ui/card';
import { InputComponent } from '../../../shared/ui/form/input';
import { TextareaComponent } from '../../../shared/ui/form/textarea';
import { IconComponent } from '../../../shared/ui/icon/icon';
import { LintReportComponent } from '../../../shared/ui/lint-report';
import { ManifestSummaryComponent } from '../../../shared/ui/manifest-summary';
import { SkeletonTextComponent } from '../../../shared/ui/misc';
import {
  SegmentedComponent,
  TabsComponent,
  type SegmentOption,
  type TabItem,
} from '../../../shared/ui/tabs';
import { ProjectCreatedHandler } from './project-created';

const EXAMPLES = [
  'Let support agents look up orders and shipment status in our Postgres database, and draft refund requests that need approval.',
  'Wrap the GitHub REST API so an assistant can list open pull requests, summarize review comments and label issues.',
  'A bike rental fleet manager: find available bikes near a station, report damage, and schedule repairs.',
];

type ReviewTab = 'review' | 'manifest';

@Component({
  selector: 'mf-ai-builder',
  imports: [
    CardComponent,
    CalloutComponent,
    TextareaComponent,
    InputComponent,
    ButtonComponent,
    BadgeComponent,
    IconComponent,
    SegmentedComponent,
    TabsComponent,
    ProviderPickerComponent,
    WorkflowStepsComponent,
    MarkdownComponent,
    LintReportComponent,
    ManifestSummaryComponent,
    CodeEditorComponent,
    SkeletonTextComponent,
  ],
  template: `
    <div class="grid gap-6 xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
      <mf-card
        title="Describe your server"
        icon="sparkles"
        description="The AI drafts a manifest. Nothing is saved until you create the project."
      >
        <form class="space-y-4" (submit)="generate($event)">
          <mf-textarea
            label="What should the AI client be able to do?"
            [rows]="7"
            placeholder="Describe the data sources, the actions and who uses it…"
            hint="Mention systems (databases, APIs), actions and anything that must never happen. Ctrl+Enter to generate."
            [(value)]="description"
            [error]="descriptionError()"
            (ctrlEnter)="generate()"
            data-testid="ai-description"
          />
          <div class="flex flex-wrap gap-1.5">
            @for (example of examples; track $index) {
              <button
                type="button"
                class="rounded-full border border-line px-2.5 py-1 text-left text-2xs text-fg-muted transition-colors hover:border-accent/40 hover:text-fg"
                (click)="description.set(example)"
              >
                {{ example.slice(0, 54) }}…
              </button>
            }
          </div>
          <div>
            <span class="mf-label">Language</span>
            <mf-segmented label="Language" [options]="languages" [(value)]="language" />
          </div>
          <mf-provider-picker [(provider)]="provider" [(modelName)]="model" />
          @if (error(); as e) {
            <mf-callout tone="danger" [title]="e.title">{{ errorMessage(e) }}</mf-callout>
          }
          <button
            mfButton
            variant="primary"
            type="submit"
            icon="sparkles"
            [block]="true"
            [loading]="pending()"
            data-testid="ai-generate"
          >
            {{ draft() ? 'Regenerate draft' : 'Generate draft' }}
          </button>
        </form>
      </mf-card>

      <div class="min-w-0 space-y-4">
        @if (pending() && !draft()) {
          <mf-card title="Drafting your server…" icon="loader">
            <p class="mb-4 text-[13px] text-fg-muted">
              Planning tools, choosing integrations and validating the manifest. This can take up to
              a minute.
            </p>
            <mf-skeleton-text [lines]="6" />
          </mf-card>
        } @else if (draft(); as d) {
          <mf-card title="Draft review" icon="clipboard-check" data-testid="ai-draft">
            <div cardActions class="flex flex-wrap items-center gap-1.5">
              <mf-badge tone="accent" icon="bot">{{ d.provider }}</mf-badge>
              <mf-badge [mono]="true">{{ d.model }}</mf-badge>
            </div>

            <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_240px]">
              <div class="min-w-0">
                <h3 class="mf-overline mb-2">Rationale</h3>
                <mf-markdown [source]="d.rationale" />
                @if (d.warnings.length) {
                  <mf-callout tone="warning" class="mt-4" title="Things to check">
                    <ul class="list-disc space-y-1 pl-4">
                      @for (w of d.warnings; track $index) {
                        <li>{{ w }}</li>
                      }
                    </ul>
                  </mf-callout>
                }
              </div>
              <div>
                <h3 class="mf-overline mb-2">Workflow</h3>
                <mf-workflow-steps [steps]="d.steps" />
              </div>
            </div>

            <h3 class="mf-overline mt-6 mb-2">Lint</h3>
            <mf-lint-report [report]="d.lint" [navigable]="true" (pathClick)="reveal($event)" />
          </mf-card>

          <mf-card [padded]="false">
            <mf-tabs class="px-4 pt-1 sm:px-5" [tabs]="tabs" [(active)]="tab" label="Draft" />
            <div class="p-4 sm:p-5">
              @switch (tab()) {
                @case ('review') {
                  @if (check().manifest; as m) {
                    <mf-manifest-summary [manifest]="m" />
                  } @else {
                    <mf-callout tone="danger" title="The edited manifest doesn’t parse"
                      >Fix it in the Manifest tab to see the review.</mf-callout
                    >
                  }
                }
                @case ('manifest') {
                  <p class="mb-3 text-xs text-fg-muted">
                    Edit anything before creating the project. Changes are validated against the
                    manifest schema as you type.
                  </p>
                  <mf-code-editor
                    #editor
                    [(value)]="manifestText"
                    language="yaml"
                    height="520px"
                    path="draft.mcpforge.yaml"
                    [markers]="markers()"
                    ariaLabel="Draft manifest"
                  />
                  <p
                    class="mt-2 text-xs"
                    [class]="problemCount() ? 'text-danger' : 'text-fg-subtle'"
                  >
                    {{
                      problemCount()
                        ? problemCount() +
                          ' schema problem(s) — hover the underlined text for details. The backend rejects invalid manifests.'
                        : 'Valid against mcpforge.dev/v1.'
                    }}
                  </p>
                }
              }
            </div>
            <div
              cardFooter
              class="flex flex-col gap-3 border-t border-line px-4 py-3 sm:flex-row sm:items-start sm:px-5"
            >
              <mf-input
                class="flex-1"
                ariaLabel="Project name"
                placeholder="Project name"
                [(value)]="projectName"
                [error]="createError()"
              />
              <div class="flex gap-2">
                <button mfButton variant="ghost" type="button" (click)="discard()">Discard</button>
                <button
                  mfButton
                  variant="primary"
                  type="button"
                  icon="check"
                  [disabled]="!check().manifest"
                  [loading]="creating()"
                  (click)="create()"
                  data-testid="ai-create"
                >
                  Create project from draft
                </button>
              </div>
            </div>
          </mf-card>
        } @else {
          <mf-card>
            <div class="px-2 py-10 text-center">
              <span
                class="mx-auto grid size-11 place-items-center rounded-xl border border-line bg-elevated text-accent-text"
              >
                <mf-icon name="wand-sparkles" class="size-5" />
              </span>
              <h3 class="mt-4 text-sm font-semibold text-fg">Your draft appears here</h3>
              <p class="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-fg-muted">
                You’ll see the reasoning, every tool with its read/write classification, lint
                results and the full manifest — editable — before anything is created. Tools that
                change data always start as pending approval.
              </p>
            </div>
          </mf-card>
        }
      </div>
    </div>
  `,
})
export class AiBuilderComponent {
  private readonly ai = inject(AiApi);
  private readonly projects = inject(ProjectsApi);
  private readonly org = inject(OrgContextService);
  private readonly created = inject(ProjectCreatedHandler);
  private readonly editor = viewChild<CodeEditorComponent>('editor');

  protected readonly examples = EXAMPLES;
  protected readonly languages: SegmentOption<Language>[] = [
    { value: 'python', label: 'Python' },
    { value: 'typescript', label: 'TypeScript' },
  ];
  protected readonly tabs: TabItem<ReviewTab>[] = [
    { id: 'review', label: 'Review', icon: 'list-checks' },
    { id: 'manifest', label: 'Manifest', icon: 'file-code' },
  ];

  protected readonly description = signal('');
  protected readonly language = signal<Language>('python');
  protected readonly provider = signal<AiProviderId | ''>('');
  protected readonly model = signal('');
  protected readonly pending = signal(false);
  protected readonly touched = signal(false);
  protected readonly error = signal<ApiError | null>(null);
  protected readonly draft = signal<AiSpecResponse | null>(null);
  protected readonly tab = signal<ReviewTab>('review');
  protected readonly creating = signal(false);
  protected readonly createError = signal<string | null>(null);

  protected readonly manifestText = linkedSignal(() => {
    const d = this.draft();
    return d ? toText(d.manifest, 'yaml') : '';
  });
  protected readonly projectName = linkedSignal(
    () => this.draft()?.manifest.metadata.displayName ?? '',
  );

  protected readonly check = computed(() => checkManifestText(this.manifestText(), 'yaml'));
  protected readonly problemCount = computed(() =>
    this.check().parseError ? 1 : this.check().problems.length,
  );
  protected readonly markers = computed(() =>
    manifestMarkers(this.manifestText(), this.check(), this.draft()?.lint.issues ?? []),
  );

  protected readonly descriptionError = computed(() => {
    if (!this.touched()) return null;
    const text = this.description().trim();
    if (!text) return 'Describe what the server should do.';
    if (text.length < 20) return 'Add a bit more detail (at least 20 characters).';
    return null;
  });

  protected generate(event?: Event): void {
    event?.preventDefault();
    this.touched.set(true);
    if (this.descriptionError() || this.pending()) return;
    this.pending.set(true);
    this.error.set(null);
    this.ai
      .spec({
        description: this.description().trim(),
        language: this.language(),
        provider: this.provider() || undefined,
        model:
          this.provider() && this.provider() !== 'offline' ? this.model() || undefined : undefined,
      })
      .subscribe({
        next: (draft) => {
          this.pending.set(false);
          this.draft.set(draft);
          this.tab.set('review');
          this.createError.set(null);
        },
        error: (err: unknown) => {
          this.pending.set(false);
          this.error.set(ApiError.from(err));
        },
      });
  }

  protected errorMessage(error: ApiError): string {
    if (error.status === 429) {
      return `AI requests are limited to 30 per minute.${error.retryAfterSeconds ? ` Try again in ${error.retryAfterSeconds}s.` : ''}`;
    }
    if (error.status === 502 || error.status === 503)
      return 'The generator service is unavailable right now. Try again shortly.';
    return error.detail ?? error.title;
  }

  protected reveal(path: string): void {
    this.tab.set('manifest');
    setTimeout(() => {
      const range = locatePath(this.manifestText(), parsePath(path));
      if (range)
        this.editor()?.revealPosition(
          range.start.line,
          range.start.column,
          range.end.line,
          range.end.column,
        );
    }, 250);
  }

  protected discard(): void {
    this.draft.set(null);
  }

  protected create(): void {
    const manifest = this.check().manifest;
    const name = this.projectName().trim();
    if (!manifest) return;
    if (!name) {
      this.createError.set('Give the project a name.');
      return;
    }
    this.creating.set(true);
    this.createError.set(null);
    this.projects
      .create({
        name,
        description: manifest.metadata.description ?? undefined,
        domain: manifest.metadata.domain ?? undefined,
        language: manifest.runtime?.language ?? this.language(),
        organizationId: this.org.currentId() ?? undefined,
        manifest,
      })
      .subscribe({
        next: (project) =>
          this.created.done(
            project,
            'Created from the AI draft. Review pending write tools before generating.',
          ),
        error: (err: unknown) => {
          this.creating.set(false);
          const e = ApiError.from(err);
          this.createError.set(e.fieldError('name') ?? e.detail ?? e.title);
        },
      });
  }
}
