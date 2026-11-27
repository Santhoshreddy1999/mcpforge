import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiError } from '../../core/api/api-error';
import { CredentialsApi } from '../../core/api/credentials.api';
import { IntegrationsApi } from '../../core/api/integrations.api';
import { ToolsApi } from '../../core/api/tools.api';
import { ProjectContextService } from '../../core/context/project-context.service';
import type {
  ApplyImportResponse,
  ConnectionTestResult,
  Integration,
  ProjectRole,
} from '../../core/models/api';
import type { IntegrationSpec, IntegrationType, RestPreset } from '../../core/models/manifest';
import { ToastService } from '../../core/notify/toast.service';
import { environmentNames } from '../../core/util/environments';
import { formatRelative, pluralize } from '../../core/util/format';
import { projectCapabilities, ROLE_HINT } from '../../core/util/roles';
import { integrationStatusView } from '../../core/util/status';
import { BadgeComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { ConfirmService } from '../../shared/ui/dialog/confirm';
import { DialogService } from '../../shared/ui/dialog/dialog.service';
import { SelectComponent, type SelectOption } from '../../shared/ui/form/select';
import { IconComponent } from '../../shared/ui/icon/icon';
import { MENU_DIRECTIVES, MenuButtonComponent, type MenuAction } from '../../shared/ui/menu';
import { SkeletonComponent } from '../../shared/ui/misc';
import { ErrorStateComponent } from '../../shared/ui/states';
import { IntegrationEditorComponent, type IntegrationEditorData } from './integration-editor';
import {
  INTEGRATION_KINDS,
  integrationKind,
  newIntegrationSpec,
  REST_PRESETS,
  supportsReadOnly,
} from './integration-presets';
import { IntrospectDialogComponent, type IntrospectData } from './introspect-dialog';
import { OpenApiImportComponent, type OpenApiImportData } from './openapi-import';

const INTROSPECTABLE: IntegrationType[] = ['postgres', 'mysql', 'mongodb'];

/** Integration cards with test, introspection, OpenAPI import and editing. Shared by the builder tab and the Integrations page. */
@Component({
  selector: 'mf-integrations-panel',
  imports: [
    RouterLink,
    BadgeComponent,
    ButtonComponent,
    SelectComponent,
    IconComponent,
    MENU_DIRECTIVES,
    MenuButtonComponent,
    SkeletonComponent,
    ErrorStateComponent,
  ],
  template: `
    <div class="mb-4 flex flex-wrap items-start justify-between gap-3">
      <p class="max-w-2xl text-[13px] leading-relaxed text-fg-muted">
        Integrations are the systems your tools talk to. They hold connection settings only —
        passwords and tokens are stored separately as encrypted credentials.
      </p>
      <div class="flex flex-wrap items-center gap-2">
        @if (environments().length > 1) {
          <mf-select
            class="w-40"
            size="sm"
            ariaLabel="Environment for connection tests"
            [options]="environmentOptions()"
            [(value)]="environment"
          />
        }
        <button
          mfButton
          icon="file-json"
          type="button"
          [disabled]="!caps().canEdit"
          (click)="importOpenApi()"
          data-testid="import-openapi"
        >
          Import OpenAPI
        </button>
        <button
          mfButton
          variant="primary"
          icon="plus"
          iconRight="chevron-down"
          type="button"
          [disabled]="!caps().canEdit"
          [cdkMenuTriggerFor]="addMenu"
          data-testid="add-integration"
        >
          Add integration
        </button>
      </div>
    </div>

    <ng-template #addMenu>
      <div cdkMenu class="mf-menu min-w-56">
        @for (k of kinds; track k.type) {
          <button
            cdkMenuItem
            type="button"
            class="mf-menu-item"
            (cdkMenuItemTriggered)="create(k.type)"
          >
            <mf-icon [name]="k.icon" class="size-3.5" />
            {{ k.label }}
          </button>
        }
        <div class="mf-menu-separator" role="separator"></div>
        <p class="px-2.5 pt-1 pb-1 text-2xs font-medium tracking-wide text-fg-subtle uppercase">
          Presets
        </p>
        @for (p of restPresets; track p.preset) {
          <button
            cdkMenuItem
            type="button"
            class="mf-menu-item"
            (cdkMenuItemTriggered)="create('rest', p.preset)"
          >
            <mf-icon name="globe" class="size-3.5" />
            {{ p.label }}
          </button>
        }
      </div>
    </ng-template>

    @if (integrations.error() && !rows().length) {
      <div class="mf-card">
        <mf-error-state
          [error]="integrations.error()"
          title="Integrations couldn’t be loaded"
          (retry)="integrations.reload()"
        />
      </div>
    } @else if (!integrations.hasValue() && !rows().length) {
      <div class="grid gap-4 md:grid-cols-2">
        @for (i of [1, 2]; track i) {
          <div class="mf-card space-y-3 p-4">
            <mf-skeleton class="h-5 w-40" />
            <mf-skeleton class="h-4 w-full" />
            <mf-skeleton class="h-8 w-48" />
          </div>
        }
      </div>
    } @else if (!rows().length) {
      <section class="mf-card p-6" data-testid="integrations-empty">
        <div class="mx-auto max-w-xl text-center">
          <span
            class="mx-auto mb-3 grid size-11 place-items-center rounded-xl border border-line bg-elevated text-fg-muted"
            ><mf-icon name="plug" class="size-5"
          /></span>
          <h3 class="text-[15px] font-semibold text-fg">Connect your first system</h3>
          <p class="mt-1 text-[13px] text-fg-muted">
            Pick a starting point. You can import an OpenAPI document to create a REST integration
            and its tools in one go.
          </p>
        </div>
        <div class="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <button
            type="button"
            class="mf-gallery-card"
            [disabled]="!caps().canEdit"
            (click)="importOpenApi()"
          >
            <mf-icon name="file-json" class="size-4 text-accent" />
            <span class="text-[13px] font-medium text-fg">Import OpenAPI</span>
            <span class="text-xs text-fg-muted">Generate tools from an API description.</span>
          </button>
          @for (p of restPresets.slice(1); track p.preset) {
            <button
              type="button"
              class="mf-gallery-card"
              [disabled]="!caps().canEdit"
              (click)="create('rest', p.preset)"
            >
              <mf-icon name="globe" class="size-4 text-fg-subtle" />
              <span class="text-[13px] font-medium text-fg">{{ p.label }}</span>
              <span class="text-xs text-fg-muted">{{ p.description }}</span>
            </button>
          }
          @for (k of kinds.slice(1); track k.type) {
            <button
              type="button"
              class="mf-gallery-card"
              [disabled]="!caps().canEdit"
              (click)="create(k.type)"
            >
              <mf-icon [name]="k.icon" class="size-4 text-fg-subtle" />
              <span class="text-[13px] font-medium text-fg">{{ k.label }}</span>
              <span class="text-xs text-fg-muted">{{ k.description }}</span>
            </button>
          }
        </div>
      </section>
    } @else {
      <div class="grid gap-4 md:grid-cols-2" data-testid="integration-list">
        @for (i of rows(); track i.id) {
          @let status = statusOf(i);
          @let test = tests()[i.id];
          <article class="mf-card flex flex-col p-4" data-testid="integration-card">
            <header class="flex items-start gap-3">
              <span
                class="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-elevated text-fg-muted"
                ><mf-icon [name]="kindOf(i).icon" class="size-4"
              /></span>
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    class="truncate text-left text-[14px] font-semibold text-fg hover:text-accent"
                    (click)="edit(i)"
                  >
                    {{ i.name }}
                  </button>
                  <mf-badge [tone]="status.tone" [dot]="true">{{ status.label }}</mf-badge>
                </div>
                <p class="mt-0.5 truncate font-mono text-2xs text-fg-subtle">
                  {{ i.key }} · {{ kindOf(i).label }}
                </p>
              </div>
              <mf-menu-button [items]="actionsFor(i)" [label]="'Actions for ' + i.name" />
            </header>

            @if (i.description) {
              <p class="mt-3 line-clamp-2 text-xs text-fg-muted">{{ i.description }}</p>
            }
            <div class="mt-3 flex flex-wrap items-center gap-1.5">
              @switch (i.config.type) {
                @case ('rest') {
                  <span
                    class="max-w-full truncate rounded-xs bg-elevated px-1.5 py-0.5 font-mono text-2xs text-fg-muted"
                    >{{ restUrl(i.config) }}</span
                  >
                }
                @case ('llm') {
                  <span
                    class="rounded-xs bg-elevated px-1.5 py-0.5 font-mono text-2xs text-fg-muted"
                    >{{ llmModel(i.config) }}</span
                  >
                }
              }
              @if (readOnlyCapable(i)) {
                @if (i.readOnly) {
                  <mf-badge tone="success" icon="shield-check">Read-only</mf-badge>
                } @else {
                  <mf-badge tone="warning" icon="triangle-alert">Writes enabled</mf-badge>
                }
              }
            </div>

            <dl class="mt-3 grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt class="text-fg-subtle">Used by</dt>
                <dd class="mt-0.5 text-fg">{{ usage(i) }}</dd>
              </div>
              <div>
                <dt class="text-fg-subtle">Credentials</dt>
                <dd class="mt-0.5" [class]="missing(i).length ? 'text-warning' : 'text-fg'">
                  @if (missing(i).length) {
                    <a
                      class="hover:underline"
                      [routerLink]="['/projects', projectId(), 'builder', 'environment']"
                      >{{ missing(i).length }} missing</a
                    >
                  } @else if (i.requiredEnv.length) {
                    All set
                  } @else {
                    None needed
                  }
                </dd>
              </div>
            </dl>

            @if (test) {
              <p
                class="mt-3 flex items-start gap-1.5 rounded-md px-2.5 py-2 text-xs"
                [class]="test.ok ? 'bg-success/10 text-success' : 'bg-danger/10 text-danger'"
                role="status"
                data-testid="test-result"
              >
                <mf-icon
                  [name]="test.ok ? 'circle-check' : 'circle-x'"
                  class="mt-px size-3.5 shrink-0"
                />
                <span class="min-w-0 break-words"
                  >{{ test.message }}
                  @if (test.ok) {
                    · {{ test.latencyMs }} ms
                  }
                </span>
              </p>
            } @else if (i.statusMessage && i.status === 'ERROR') {
              <p class="mt-3 line-clamp-2 rounded-md bg-danger/10 px-2.5 py-2 text-xs text-danger">
                {{ i.statusMessage }}
              </p>
            }

            <footer class="mt-auto flex flex-wrap items-center gap-2 pt-4">
              <button
                mfButton
                size="sm"
                icon="plug-zap"
                type="button"
                [loading]="testing() === i.id"
                (click)="testConnection(i)"
                data-testid="test-connection"
              >
                Test connection
              </button>
              @if (introspectable(i)) {
                <button
                  mfButton
                  size="sm"
                  variant="ghost"
                  icon="scan-search"
                  type="button"
                  [disabled]="!caps().canEdit"
                  (click)="introspect(i)"
                  data-testid="introspect"
                >
                  Introspect
                </button>
              }
              <span class="ml-auto text-2xs text-fg-subtle">{{
                i.lastTestedAt ? 'Tested ' + relative(i.lastTestedAt) : 'Never tested'
              }}</span>
            </footer>
          </article>
        }
      </div>
    }
  `,
  styles: `
    .mf-gallery-card {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 0.375rem;
      border-radius: 0.625rem;
      border: 1px solid var(--color-line);
      background: var(--color-surface);
      padding: 0.875rem;
      text-align: left;
      transition:
        border-color 150ms,
        background-color 150ms;
    }
    .mf-gallery-card:hover:not(:disabled) {
      border-color: color-mix(in oklab, var(--color-accent) 50%, transparent);
      background: color-mix(in oklab, var(--color-accent) 5%, var(--color-surface));
    }
    .mf-gallery-card:disabled {
      cursor: not-allowed;
      opacity: 0.6;
    }
  `,
})
export class IntegrationsPanelComponent {
  private readonly api = inject(IntegrationsApi);
  private readonly credentialsApi = inject(CredentialsApi);
  private readonly toolsApi = inject(ToolsApi);
  private readonly context = inject(ProjectContextService);
  private readonly dialogs = inject(DialogService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly projectId = input.required<string>();
  readonly role = input<ProjectRole | null | undefined>(null);

  protected readonly kinds = INTEGRATION_KINDS;
  protected readonly restPresets = REST_PRESETS;
  protected readonly caps = computed(() => projectCapabilities(this.role()));
  protected readonly integrations = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.api.list(params),
  });
  protected readonly rows = linkedSignal<Integration[]>(() =>
    this.integrations.hasValue() ? this.integrations.value() : [],
  );
  private readonly envs = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.credentialsApi.environments(params),
    defaultValue: [],
  });
  protected readonly environments = computed(() =>
    environmentNames(this.envs.hasValue() ? this.envs.value() : []),
  );
  protected readonly environmentOptions = computed<SelectOption<string>[]>(() =>
    this.environments().map((e) => ({ value: e, label: e })),
  );
  protected readonly environment = linkedSignal<string>(() => this.environments()[0]);
  protected readonly testing = signal<string | null>(null);
  protected readonly tests = linkedSignal<Record<string, ConnectionTestResult>>(() => {
    this.projectId();
    this.environment();
    return {};
  });
  protected readonly relative = (iso: string) => formatRelative(iso);

  protected kindOf(i: Integration) {
    return integrationKind(i.type);
  }

  protected statusOf(i: Integration) {
    const test = this.tests()[i.id];
    return test ? integrationStatusView(test.ok ? 'OK' : 'ERROR') : integrationStatusView(i.status);
  }

  protected readOnlyCapable(i: Integration): boolean {
    return supportsReadOnly(i.type);
  }

  protected introspectable(i: Integration): boolean {
    return INTROSPECTABLE.includes(i.type);
  }

  protected restUrl(spec: IntegrationSpec): string {
    return spec.type === 'rest' ? spec.baseUrl : '';
  }

  protected llmModel(spec: IntegrationSpec): string {
    return spec.type === 'llm' ? `${spec.provider} · ${spec.model}` : '';
  }

  protected usage(i: Integration): string {
    const parts: string[] = [];
    if (i.usedBy.tools.length) parts.push(pluralize(i.usedBy.tools.length, 'tool'));
    if (i.usedBy.resources.length) parts.push(pluralize(i.usedBy.resources.length, 'resource'));
    return parts.join(' · ') || 'Nothing yet';
  }

  protected missing(i: Integration) {
    return i.requiredEnv.filter((e) => e.required && !e.satisfiedBy);
  }

  protected actionsFor(i: Integration): MenuAction[] {
    const canEdit = this.caps().canEdit;
    return [
      { label: 'Edit', icon: 'square-pen', run: () => void this.edit(i) },
      { label: 'Test connection', icon: 'plug-zap', run: () => this.testConnection(i) },
      ...(this.introspectable(i)
        ? [
            {
              label: 'Introspect schema',
              icon: 'scan-search' as const,
              disabled: !canEdit,
              hint: ROLE_HINT.edit,
              run: () => void this.introspect(i),
            },
          ]
        : []),
      {
        label: 'Delete',
        icon: 'trash',
        danger: true,
        separatorBefore: true,
        disabled: !canEdit,
        hint: ROLE_HINT.edit,
        run: () => void this.remove(i),
      },
    ];
  }

  protected create(type: IntegrationType, preset?: RestPreset): void {
    void this.openEditor(null, newIntegrationSpec(type, preset));
  }

  protected edit(i: Integration): void {
    void this.openEditor(i);
  }

  protected testConnection(i: Integration): void {
    this.testing.set(i.id);
    this.api.test(this.projectId(), i.id, this.environment()).subscribe({
      next: (result) => {
        this.testing.set(null);
        this.tests.update((t) => ({ ...t, [i.id]: result }));
        this.rows.update((rows) =>
          rows.map((x) =>
            x.id === i.id
              ? {
                  ...x,
                  status: result.ok ? 'OK' : 'ERROR',
                  statusMessage: result.message,
                  lastTestedAt: new Date().toISOString(),
                }
              : x,
          ),
        );
      },
      error: (err: unknown) => {
        this.testing.set(null);
        const e = ApiError.from(err);
        this.tests.update((t) => ({
          ...t,
          [i.id]: { ok: false, latencyMs: 0, message: e.detail || e.title },
        }));
      },
    });
  }

  protected async importOpenApi(): Promise<void> {
    const ref = this.dialogs.open<ApplyImportResponse, OpenApiImportData, OpenApiImportComponent>(
      OpenApiImportComponent,
      {
        width: '760px',
        data: {
          projectId: this.projectId(),
          existingToolNames: await this.toolNames(),
          takenKeys: this.rows().map((r) => r.key),
        },
      },
    );
    if (await firstValueFrom(ref.closed)) this.refresh();
  }

  protected async introspect(i: Integration): Promise<void> {
    const ref = this.dialogs.open<ApplyImportResponse, IntrospectData, IntrospectDialogComponent>(
      IntrospectDialogComponent,
      {
        width: '760px',
        data: {
          projectId: this.projectId(),
          integration: i,
          environments: this.environments(),
          existingToolNames: await this.toolNames(),
        },
      },
    );
    if (await firstValueFrom(ref.closed)) this.refresh();
  }

  private async openEditor(integration: Integration | null, spec?: IntegrationSpec): Promise<void> {
    const ref = this.dialogs.drawer<Integration, IntegrationEditorData, IntegrationEditorComponent>(
      IntegrationEditorComponent,
      {
        width: '680px',
        data: {
          projectId: this.projectId(),
          integration,
          spec,
          takenKeys: this.rows().map((r) => r.key),
          canEdit: this.caps().canEdit,
          isAdmin: this.caps().isAdmin,
        },
      },
    );
    if (await firstValueFrom(ref.closed)) this.refresh();
  }

  private async remove(i: Integration): Promise<void> {
    const used = i.usedBy.tools.length + i.usedBy.resources.length;
    const ok = await this.confirm.confirm({
      title: `Delete ${i.name}?`,
      message: used
        ? `It is still used by ${this.usage(i).toLowerCase()}. Remove or reassign those first — the API refuses to delete integrations that are in use.`
        : 'Its connection settings are removed. Credentials stay until you delete them.',
      confirmLabel: 'Delete integration',
      tone: 'danger',
    });
    if (!ok) return;
    this.api.delete(this.projectId(), i.id).subscribe({
      next: () => {
        this.rows.update((rows) => rows.filter((x) => x.id !== i.id));
        this.toast.success(`${i.name} deleted`);
        this.context.reload();
      },
      error: (err: unknown) => {
        const e = ApiError.from(err);
        this.toast.error(
          e.status === 409 ? `${i.name} is still in use` : 'Couldn’t delete the integration',
          e.detail,
        );
      },
    });
  }

  private refresh(): void {
    this.integrations.reload();
    this.context.reload();
  }

  private async toolNames(): Promise<string[]> {
    try {
      return (await firstValueFrom(this.toolsApi.list(this.projectId()))).map((t) => t.name);
    } catch {
      return [];
    }
  }
}
