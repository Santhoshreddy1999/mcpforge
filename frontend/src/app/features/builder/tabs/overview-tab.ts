import { Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { ApiError } from '../../../core/api/api-error';
import { ProjectsApi } from '../../../core/api/projects.api';
import { ProjectContextService } from '../../../core/context/project-context.service';
import type { ProjectDetail, ValidationResult } from '../../../core/models/api';
import { ToastService } from '../../../core/notify/toast.service';
import { formatDateTime, formatRelative } from '../../../core/util/format';
import { projectCapabilities } from '../../../core/util/roles';
import { BadgeComponent } from '../../../shared/ui/badge';
import { ButtonComponent } from '../../../shared/ui/button';
import { CalloutComponent, CardComponent } from '../../../shared/ui/card';
import { InputComponent } from '../../../shared/ui/form/input';
import { TextareaComponent } from '../../../shared/ui/form/textarea';
import { IconComponent } from '../../../shared/ui/icon/icon';
import type { IconName } from '../../../shared/ui/icon/icons';
import { KeyValueComponent, KeyValueListComponent } from '../../../shared/ui/key-value';
import { LintReportComponent } from '../../../shared/ui/lint-report';
import { ProjectActions } from '../../projects/project-actions';
import { isClientConnected } from '../client-connected';

type StepState = 'done' | 'todo' | 'attention' | 'optional';

interface ChecklistStep {
  id: string;
  title: string;
  text: string;
  state: StepState;
  icon: IconName;
  link: unknown[];
  query?: Record<string, string>;
  cta: string;
}

@Component({
  selector: 'mf-builder-overview-tab',
  imports: [
    RouterLink,
    CardComponent,
    CalloutComponent,
    ButtonComponent,
    BadgeComponent,
    IconComponent,
    InputComponent,
    TextareaComponent,
    KeyValueListComponent,
    KeyValueComponent,
    LintReportComponent,
  ],
  template: `
    @if (project(); as p) {
      <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div class="min-w-0 space-y-4">
          <section class="grid grid-cols-2 gap-3 md:grid-cols-5" aria-label="Project contents">
            @for (stat of stats(); track stat.label) {
              <a
                [routerLink]="stat.link"
                class="mf-card block px-4 py-3 transition-colors hover:border-line-strong"
              >
                <p class="flex items-center gap-1.5 text-xs text-fg-muted">
                  <mf-icon [name]="stat.icon" class="size-3.5" />{{ stat.label }}
                </p>
                <p class="mt-1 text-xl font-semibold text-fg tabular-nums">{{ stat.value }}</p>
                @if (stat.hint) {
                  <p class="text-2xs" [class]="stat.warn ? 'text-warning' : 'text-fg-subtle'">
                    {{ stat.hint }}
                  </p>
                }
              </a>
            }
          </section>

          <mf-card
            title="Path to a running server"
            icon="list-checks"
            [description]="doneCount() + ' of ' + checklist().length + ' steps complete'"
            data-testid="checklist"
          >
            <div
              class="mb-4 h-1.5 overflow-hidden rounded-full bg-elevated"
              role="progressbar"
              [attr.aria-valuenow]="doneCount()"
              aria-valuemin="0"
              [attr.aria-valuemax]="checklist().length"
              aria-label="Checklist progress"
            >
              <div
                class="h-full rounded-full bg-accent transition-[width] duration-500"
                [style.width.%]="(doneCount() / checklist().length) * 100"
              ></div>
            </div>
            <ol class="divide-y divide-line">
              @for (step of checklist(); track step.id; let i = $index) {
                <li class="flex items-start gap-3 py-3">
                  <span
                    class="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-2xs font-semibold"
                    [class]="
                      step.state === 'done'
                        ? 'border-success/40 bg-success/12 text-success'
                        : step.state === 'attention'
                          ? 'border-warning/40 bg-warning/12 text-warning'
                          : 'border-line bg-elevated text-fg-muted'
                    "
                  >
                    @if (step.state === 'done') {
                      <mf-icon name="check" class="size-3.5" />
                    } @else if (step.state === 'attention') {
                      <mf-icon name="triangle-alert" class="size-3" />
                    } @else {
                      {{ i + 1 }}
                    }
                  </span>
                  <div class="min-w-0 flex-1">
                    <p
                      class="text-[13px] font-medium"
                      [class]="
                        step.state === 'done'
                          ? 'text-fg-muted line-through decoration-fg-subtle/50'
                          : 'text-fg'
                      "
                    >
                      {{ step.title }}
                      @if (step.state === 'optional') {
                        <span class="ml-1 text-2xs font-normal text-fg-subtle">optional</span>
                      }
                    </p>
                    <p class="mt-0.5 text-xs leading-relaxed text-fg-muted">{{ step.text }}</p>
                  </div>
                  @if (step.state !== 'done') {
                    <a
                      mfButton
                      size="sm"
                      [variant]="step.state === 'attention' ? 'primary' : 'secondary'"
                      [routerLink]="step.link"
                      [queryParams]="step.query ?? null"
                    >
                      {{ step.cta }}
                    </a>
                  }
                </li>
              }
            </ol>
          </mf-card>

          <mf-card
            title="Validation"
            icon="shield-check"
            description="Schema check plus the generator’s linter. Nothing is saved."
          >
            <button
              cardActions
              mfButton
              size="sm"
              icon="play"
              [loading]="validating()"
              (click)="validate()"
              data-testid="validate"
            >
              Validate
            </button>
            @if (validation(); as v) {
              <div class="mb-3 flex items-center gap-2">
                @if (v.valid) {
                  <mf-badge tone="success" icon="circle-check">Valid</mf-badge>
                } @else {
                  <mf-badge tone="danger" icon="circle-x">Needs fixes</mf-badge>
                }
                <span class="text-xs text-fg-subtle">Checked {{ validatedAt() }}</span>
              </div>
              @if (v.schemaErrors.length) {
                <mf-callout tone="danger" class="mb-3" title="Schema errors">
                  <ul class="space-y-0.5">
                    @for (e of v.schemaErrors; track $index) {
                      <li>
                        <button
                          type="button"
                          class="font-mono text-2xs text-accent-text hover:underline"
                          (click)="goToPath(e.path)"
                        >
                          {{ e.path }}
                        </button>
                        — {{ e.message }}
                      </li>
                    }
                  </ul>
                </mf-callout>
              }
              <mf-lint-report [report]="v.lint" [navigable]="true" (pathClick)="goToPath($event)" />
            } @else if (validateError(); as e) {
              <mf-callout tone="danger" [title]="e.title">{{
                e.detail ?? 'Validation failed to run.'
              }}</mf-callout>
            } @else {
              <p class="text-[13px] text-fg-muted">
                Run a validation to see errors and warnings before generating code. Paths link
                straight into the manifest editor.
              </p>
            }
          </mf-card>
        </div>

        <div class="space-y-4">
          <mf-card title="Details" icon="info">
            <button
              cardActions
              mfButton
              size="sm"
              variant="ghost"
              [icon]="editing() ? 'x' : 'pencil'"
              [disabled]="!caps().canEdit"
              (click)="toggleEdit(p)"
            >
              {{ editing() ? 'Cancel' : 'Edit' }}
            </button>
            @if (editing()) {
              <form class="space-y-3" (submit)="save($event, p)">
                <mf-input
                  label="Name"
                  [(value)]="editName"
                  [error]="saveError()"
                  [required]="true"
                />
                <mf-textarea
                  label="Description"
                  [rows]="4"
                  [(value)]="editDescription"
                  hint="Shown to AI clients as the server’s purpose."
                />
                <mf-input label="Domain" [(value)]="editDomain" [optional]="true" />
                <div class="flex justify-end">
                  <button mfButton variant="primary" size="sm" type="submit" [loading]="saving()">
                    Save details
                  </button>
                </div>
              </form>
            } @else {
              <mf-kv-list>
                <mf-kv label="Identifier" [mono]="true" [copy]="p.slug">{{ p.slug }}</mf-kv>
                <mf-kv label="Domain">{{ p.domain || '—' }}</mf-kv>
                <mf-kv label="Language">{{
                  p.language === 'python' ? 'Python' : 'TypeScript'
                }}</mf-kv>
                <mf-kv label="Manifest version" [mono]="true">{{
                  p.settings.metadata.version
                }}</mf-kv>
                <mf-kv label="Transports">{{
                  (p.settings.runtime.transports ?? []).join(', ') || '—'
                }}</mf-kv>
                <mf-kv label="Client auth">{{ p.settings.auth.type ?? 'none' }}</mf-kv>
                <mf-kv label="Created">{{ dateTime(p.createdAt) }}</mf-kv>
                <mf-kv label="Updated">{{ relative(p.updatedAt) }}</mf-kv>
              </mf-kv-list>
            }
          </mf-card>

          <mf-card title="What is an MCP server?" icon="lightbulb">
            <p class="text-[13px] leading-relaxed text-fg-muted">
              A small service AI clients connect to. It advertises
              <strong class="text-fg">tools</strong> the model can call,
              <strong class="text-fg">resources</strong> it can read and
              <strong class="text-fg">prompts</strong> users can pick. MCPForge generates the server
              code from this project, so you only describe what each tool does and where its data
              comes from.
            </p>
          </mf-card>

          <mf-card title="Project actions" icon="settings">
            <div class="flex flex-wrap gap-2">
              <button
                mfButton
                size="sm"
                icon="copy"
                [disabled]="!caps().canEdit"
                (click)="actions.clone(p)"
              >
                Clone
              </button>
              <button mfButton size="sm" icon="download" (click)="actions.export(p, 'yaml')">
                Export YAML
              </button>
              <button mfButton size="sm" icon="file-json" (click)="actions.export(p, 'json')">
                Export JSON
              </button>
              @if (p.status === 'ARCHIVED') {
                <button
                  mfButton
                  size="sm"
                  icon="archive-restore"
                  [disabled]="!caps().canEdit"
                  (click)="restore(p)"
                >
                  Restore
                </button>
              } @else {
                <button
                  mfButton
                  size="sm"
                  icon="archive"
                  [disabled]="!caps().canEdit"
                  (click)="archive(p)"
                >
                  Archive
                </button>
              }
            </div>
            @if (caps().isAdmin) {
              <div class="mt-4 rounded-md border border-danger/30 bg-danger/5 p-3">
                <p class="text-[13px] font-medium text-fg">Delete project</p>
                <p class="mt-0.5 text-xs text-fg-muted">
                  Stops its servers and removes everything. This can’t be undone.
                </p>
                <button
                  mfButton
                  size="sm"
                  variant="danger"
                  icon="trash"
                  class="mt-3"
                  (click)="remove(p)"
                >
                  Delete project
                </button>
              </div>
            }
          </mf-card>
        </div>
      </div>
    }
  `,
})
export class BuilderOverviewTab {
  private readonly api = inject(ProjectsApi);
  private readonly context = inject(ProjectContextService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  protected readonly actions = inject(ProjectActions);

  readonly projectId = input.required<string>();

  protected readonly project = this.context.current;
  protected readonly caps = computed(() => projectCapabilities(this.project()?.myRole));

  protected readonly envRequirements = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.api.envRequirements(params, 'development'),
    defaultValue: [],
  });

  protected readonly validating = signal(false);
  protected readonly validation = signal<ValidationResult | null>(null);
  protected readonly validateError = signal<ApiError | null>(null);
  protected readonly validatedAt = signal('');

  protected readonly editing = signal(false);
  protected readonly editName = signal('');
  protected readonly editDescription = signal('');
  protected readonly editDomain = signal('');
  protected readonly saving = signal(false);
  protected readonly saveError = signal<string | null>(null);

  protected readonly stats = computed(() => {
    const p = this.project();
    if (!p) return [];
    const base = ['/projects', p.id, 'builder'];
    return [
      {
        label: 'Tools',
        icon: 'wrench' as IconName,
        value: p.toolCount,
        hint: `${p.enabledToolCount} enabled`,
        warn: false,
        link: [...base, 'tools'],
      },
      {
        label: 'Pending',
        icon: 'shield-alert' as IconName,
        value: p.pendingApprovalCount,
        hint: p.pendingApprovalCount ? 'need approval' : 'all clear',
        warn: p.pendingApprovalCount > 0,
        link: [...base, 'tools'],
      },
      {
        label: 'Resources',
        icon: 'file-text' as IconName,
        value: p.resourceCount,
        hint: null,
        warn: false,
        link: [...base, 'resources'],
      },
      {
        label: 'Prompts',
        icon: 'message-square' as IconName,
        value: p.promptCount,
        hint: null,
        warn: false,
        link: [...base, 'prompts'],
      },
      {
        label: 'Integrations',
        icon: 'plug' as IconName,
        value: p.integrationCount,
        hint: null,
        warn: false,
        link: [...base, 'integrations'],
      },
    ];
  });

  protected readonly checklist = computed<ChecklistStep[]>(() => {
    const p = this.project();
    if (!p) return [];
    const base = ['/projects', p.id, 'builder'];
    const missing = (this.envRequirements.value() ?? []).filter(
      (r) => r.required && !r.satisfiedBy,
    );
    const v = p.latestVersion;
    const validation = this.validation();
    const steps: ChecklistStep[] = [
      {
        id: 'tools',
        title: 'Add at least one tool',
        text: 'Tools are the actions an AI client can take, like “find_available_bikes” or “create_ticket”.',
        state: p.toolCount > 0 ? 'done' : 'todo',
        icon: 'wrench',
        link: [...base, 'tools', 'new'],
        cta: 'Add a tool',
      },
      {
        id: 'integrations',
        title: 'Connect your data sources',
        text: 'Integrations describe the APIs and databases tools call. Databases start read-only.',
        state: p.integrationCount > 0 ? 'done' : 'optional',
        icon: 'plug',
        link: [...base, 'integrations'],
        cta: 'Add integration',
      },
      {
        id: 'credentials',
        title: 'Provide credentials',
        text: missing.length
          ? `Missing for development: ${missing.map((m) => m.name).join(', ')}. Values are encrypted and never shown again.`
          : 'Every required environment variable has a value for the development environment.',
        state: missing.length ? 'attention' : 'done',
        icon: 'key-round',
        link: [...base, 'environment'],
        cta: 'Add secrets',
      },
      {
        id: 'approvals',
        title: 'Approve write tools',
        text: p.pendingApprovalCount
          ? `${p.pendingApprovalCount} tool(s) that change data are excluded from generated servers until an admin approves them.`
          : 'No tools are waiting for approval.',
        state: p.pendingApprovalCount ? 'attention' : 'done',
        icon: 'shield-check',
        link: [...base, 'tools'],
        query: { approval: 'pending' },
        cta: 'Review',
      },
      {
        id: 'validate',
        title: 'Validate the manifest',
        text: validation
          ? validation.valid
            ? 'The last validation passed.'
            : `${validation.lint.errors} error(s) to fix before generating.`
          : 'Catch schema and lint problems early.',
        state: validation ? (validation.valid ? 'done' : 'attention') : v ? 'done' : 'todo',
        icon: 'shield',
        link: [...base, 'manifest'],
        cta: 'Open manifest',
      },
      {
        id: 'generate',
        title: 'Generate a version',
        text: v
          ? `Latest: v${v.semver}, generated ${formatRelative(v.createdAt)}.`
          : 'Produces the complete server source code as an immutable version.',
        state: v ? 'done' : 'todo',
        icon: 'package',
        link: [...base, 'versions'],
        cta: 'Generate',
      },
      {
        id: 'approve-version',
        title: 'Approve the version',
        text: 'Only approved versions can be deployed. Sandbox runs work without approval.',
        state: v?.status === 'APPROVED' ? 'done' : v ? 'attention' : 'todo',
        icon: 'badge-check',
        link: [...base, 'versions'],
        cta: 'Review version',
      },
      {
        id: 'run',
        title: 'Run it in the sandbox',
        text: 'Starts the server in an isolated container so you can call tools from the Playground.',
        state:
          p.serverStatus === 'RUNNING'
            ? 'done'
            : p.serverStatus === 'FAILED' || p.serverStatus === 'UNHEALTHY'
              ? 'attention'
              : 'todo',
        icon: 'play',
        link: [...base, 'server'],
        cta: 'Start server',
      },
      {
        id: 'client',
        title: 'Connect a client',
        text: 'Copy a ready-made configuration for Cursor, Claude, VS Code and others.',
        state: isClientConnected(p.id) ? 'done' : 'todo',
        icon: 'cable',
        link: [...base, 'server'],
        query: { section: 'clients' },
        cta: 'Get config',
      },
    ];
    return steps;
  });

  protected readonly doneCount = computed(
    () => this.checklist().filter((s) => s.state === 'done').length,
  );

  protected dateTime = formatDateTime;
  protected relative = (iso: string) => formatRelative(iso);

  protected validate(): void {
    this.validating.set(true);
    this.validateError.set(null);
    this.api.validate(this.projectId()).subscribe({
      next: (result) => {
        this.validating.set(false);
        this.validation.set(result);
        this.validatedAt.set(new Date().toLocaleTimeString());
      },
      error: (err: unknown) => {
        this.validating.set(false);
        this.validateError.set(ApiError.from(err));
      },
    });
  }

  protected goToPath(path: string): void {
    void this.router.navigate(['/projects', this.projectId(), 'builder', 'manifest'], {
      queryParams: { path },
    });
  }

  protected toggleEdit(p: ProjectDetail): void {
    if (this.editing()) {
      this.editing.set(false);
      return;
    }
    this.editName.set(p.name);
    this.editDescription.set(p.description ?? '');
    this.editDomain.set(p.domain ?? '');
    this.saveError.set(null);
    this.editing.set(true);
  }

  protected save(event: Event, p: ProjectDetail): void {
    event.preventDefault();
    const name = this.editName().trim();
    if (!name) {
      this.saveError.set('A name is required.');
      return;
    }
    this.saving.set(true);
    this.api
      .update(p.id, {
        name,
        description: this.editDescription().trim(),
        domain: this.editDomain().trim() || undefined,
      })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.editing.set(false);
          this.toast.success('Details saved');
          this.context.reload();
        },
        error: (err: unknown) => {
          this.saving.set(false);
          const e = ApiError.from(err);
          this.saveError.set(e.fieldError('name') ?? e.detail ?? e.title);
        },
      });
  }

  protected async archive(p: ProjectDetail): Promise<void> {
    if (await this.actions.archive(p)) this.context.reload();
  }

  protected async restore(p: ProjectDetail): Promise<void> {
    if (await this.actions.restore(p)) this.context.reload();
  }

  protected async remove(p: ProjectDetail): Promise<void> {
    if (await this.actions.delete(p)) void this.router.navigate(['/projects']);
  }
}
