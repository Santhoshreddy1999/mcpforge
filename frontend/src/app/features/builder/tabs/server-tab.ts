import {
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ApiError } from '../../../core/api/api-error';
import { CredentialsApi } from '../../../core/api/credentials.api';
import { ServersApi } from '../../../core/api/servers.api';
import { VersionsApi } from '../../../core/api/versions.api';
import { ProjectContextService } from '../../../core/context/project-context.service';
import type { McpServer } from '../../../core/models/api';
import { ToastService } from '../../../core/notify/toast.service';
import { DEFAULT_ENVIRONMENT, environmentNames } from '../../../core/util/environments';
import { formatDateTime, formatRelative, formatUptime } from '../../../core/util/format';
import { projectCapabilities } from '../../../core/util/roles';
import {
  healthView,
  isServerTransitional,
  serverStatusView,
  versionStatusView,
} from '../../../core/util/status';
import { BadgeComponent } from '../../../shared/ui/badge';
import { ButtonComponent } from '../../../shared/ui/button';
import { CalloutComponent, CardComponent } from '../../../shared/ui/card';
import { CopyButtonComponent } from '../../../shared/ui/copy-button';
import { SelectComponent, type SelectOption } from '../../../shared/ui/form/select';
import { SkeletonComponent } from '../../../shared/ui/misc';
import { ErrorStateComponent } from '../../../shared/ui/states';
import { ClientConfigsComponent, type ConfigMode } from '../server/client-configs';
import { ServerLogsComponent } from '../server/server-logs';

const POLL_MS = 3000;

interface MissingCredentials {
  environment: string;
  names: string[];
}

@Component({
  selector: 'mf-builder-server-tab',
  imports: [
    RouterLink,
    BadgeComponent,
    ButtonComponent,
    CalloutComponent,
    CardComponent,
    CopyButtonComponent,
    SelectComponent,
    SkeletonComponent,
    ErrorStateComponent,
    ClientConfigsComponent,
    ServerLogsComponent,
  ],
  template: `
    <div class="mb-4 flex flex-wrap items-end justify-between gap-3">
      <p class="max-w-2xl text-[13px] leading-relaxed text-fg-muted">
        The sandbox runs a generated version on this machine so you can connect real MCP clients and
        the Playground. Each environment gets its own server with its own secrets.
      </p>
      <mf-select
        class="w-44"
        size="sm"
        ariaLabel="Environment"
        [options]="environmentOptions()"
        [(value)]="environment"
        data-testid="server-environment"
      />
    </div>

    @if (servers.error() && !rows().length) {
      <div class="mf-card">
        <mf-error-state
          [error]="servers.error()"
          title="Server status couldn’t be loaded"
          (retry)="servers.reload()"
        />
      </div>
    } @else if (!servers.hasValue() && !rows().length) {
      <div class="mf-card space-y-3 p-5">
        <mf-skeleton class="h-6 w-48" /><mf-skeleton class="h-20 w-full" />
      </div>
    } @else {
      @let s = server();
      @let st = statusView();
      <mf-card [title]="'Sandbox · ' + environment()" icon="server" data-testid="server-card">
        <mf-badge
          cardActions
          [tone]="st.tone"
          [dot]="true"
          [pulse]="!!st.pulse"
          size="md"
          data-testid="server-status"
          >{{ st.label }}</mf-badge
        >

        @if (missing(); as m) {
          <mf-callout
            tone="warning"
            title="Missing credentials"
            class="mb-4"
            data-testid="missing-credentials"
          >
            The server can’t start in <strong>{{ m.environment }}</strong> until these variables
            have values:
            <span class="mt-1.5 flex flex-wrap gap-1.5">
              @for (name of m.names; track name) {
                <code class="rounded-xs bg-warning/15 px-1.5 py-0.5 font-mono text-xs text-fg">{{
                  name
                }}</code>
              }
            </span>
            <a
              mfButton
              size="sm"
              icon="key-round"
              class="mt-3"
              [routerLink]="['/projects', projectId(), 'builder', 'environment']"
              >Add secrets</a
            >
          </mf-callout>
        }
        @if (noVersion()) {
          <mf-callout tone="info" title="Nothing to run yet" class="mb-4">
            Generate a version first — the sandbox runs generated code, not the draft.
            <a
              mfButton
              size="sm"
              icon="hammer"
              class="mt-3"
              [routerLink]="['/projects', projectId(), 'builder', 'versions']"
              [queryParams]="{ generate: 1 }"
              >Generate version</a
            >
          </mf-callout>
        }
        @if (startError(); as e) {
          <mf-callout tone="danger" [title]="e.title" class="mb-4">{{ e.detail }}</mf-callout>
        }

        @if (s && s.status !== 'STOPPED') {
          @if (s.currentVersion && s.currentVersion.status !== 'APPROVED') {
            <mf-callout tone="warning" class="mb-4" data-testid="unapproved-running">
              Running version {{ s.currentVersion.semver }}, which is
              {{ versionLabel(s.currentVersion.status).toLowerCase() }}. That’s fine for testing;
              deployments only accept approved versions.
            </mf-callout>
          }
          @if (s.lastError && (s.status === 'FAILED' || s.status === 'UNHEALTHY')) {
            <mf-callout tone="danger" title="Last error" class="mb-4"
              ><span class="font-mono text-xs break-words">{{ s.lastError }}</span></mf-callout
            >
          }
          <dl class="grid gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2 lg:grid-cols-3">
            <div class="sm:col-span-2 lg:col-span-3">
              <dt class="text-xs text-fg-subtle">Endpoint</dt>
              <dd class="mt-0.5 flex items-center gap-1.5">
                @if (s.endpointUrl) {
                  <code class="truncate font-mono text-fg" data-testid="endpoint-url">{{
                    s.endpointUrl
                  }}</code>
                  <mf-copy-button [text]="s.endpointUrl" label="Copy URL" size="xs" />
                } @else {
                  <span class="text-fg-subtle">Available once the server is running</span>
                }
              </dd>
            </div>
            <div>
              <dt class="text-xs text-fg-subtle">Version</dt>
              <dd class="mt-0.5 text-fg">
                @if (s.currentVersion; as v) {
                  <span class="font-mono">{{ v.semver }}</span>
                  <span class="text-xs text-fg-subtle">v{{ v.versionNumber }}</span>
                } @else {
                  —
                }
              </dd>
            </div>
            <div>
              <dt class="text-xs text-fg-subtle">Health</dt>
              <dd class="mt-0.5">
                <mf-badge [tone]="health().tone" [dot]="true">{{ health().label }}</mf-badge>
              </dd>
            </div>
            <div>
              <dt class="text-xs text-fg-subtle">Uptime</dt>
              <dd class="mt-0.5 text-fg tabular-nums">
                {{ s.status === 'RUNNING' ? uptime(s.uptimeSeconds) : '—' }}
              </dd>
            </div>
            <div>
              <dt class="text-xs text-fg-subtle">Transport</dt>
              <dd class="mt-0.5 font-mono text-fg">{{ s.transport }}</dd>
            </div>
            <div>
              <dt class="text-xs text-fg-subtle">Isolation</dt>
              <dd class="mt-0.5 text-fg">
                {{ s.isolation === 'container' ? 'Docker container' : 'Local process' }}
              </dd>
            </div>
            <div>
              <dt class="text-xs text-fg-subtle">Started</dt>
              <dd class="mt-0.5 text-fg" [attr.title]="dateTime(s.startedAt)">
                {{ s.startedAt ? relative(s.startedAt) : '—' }}
              </dd>
            </div>
          </dl>
        } @else {
          <p class="text-[13px] text-fg-muted">
            @if (s?.stoppedAt) {
              Stopped {{ relative(s!.stoppedAt) }}. Start it again to reconnect clients.
            } @else {
              No server is running in {{ environment() }}. Starting one builds the selected version
              and injects this environment’s secrets.
            }
          </p>
        }

        <div class="mt-5 flex flex-wrap items-end gap-2 border-t border-line pt-4">
          @if (!running()) {
            <mf-select
              class="w-64"
              size="sm"
              label="Version to run"
              [options]="versionOptions()"
              [(value)]="versionId"
              placeholder="Latest version"
              data-testid="start-version"
            />
          }
          @if (selectedVersionUnapproved() && !running()) {
            <p class="basis-full text-xs text-warning sm:order-last">
              Unapproved version — fine for the sandbox, but it can’t be deployed until an admin
              approves it.
            </p>
          }
          <span class="flex flex-wrap gap-2">
            @if (running()) {
              <button
                mfButton
                size="sm"
                icon="rotate-cw"
                type="button"
                [loading]="busy() === 'restart'"
                [disabled]="!caps().canOperate || transitional()"
                (click)="restart()"
                data-testid="restart-server"
              >
                Restart
              </button>
              <button
                mfButton
                size="sm"
                variant="ghost"
                icon="circle-stop"
                type="button"
                [loading]="busy() === 'stop'"
                [disabled]="!caps().canOperate || s?.status === 'STOPPING'"
                (click)="stop()"
                data-testid="stop-server"
              >
                Stop
              </button>
              <a
                mfButton
                size="sm"
                variant="primary"
                icon="flask-conical"
                routerLink="/playground"
                [queryParams]="{ project: projectId(), server: s?.id }"
                >Open Playground</a
              >
            } @else {
              <button
                mfButton
                size="sm"
                variant="primary"
                icon="play"
                type="button"
                [loading]="busy() === 'start'"
                [disabled]="!caps().canOperate"
                (click)="start()"
                data-testid="start-server"
              >
                Start server
              </button>
            }
          </span>
          @if (!caps().canOperate) {
            <p class="basis-full text-xs text-fg-subtle">
              Starting and stopping servers requires the Operator role.
            </p>
          }
        </div>
      </mf-card>

      @if (s && s.status !== 'STOPPED') {
        <mf-card class="mt-4" title="Logs" icon="scroll-text">
          <mf-server-logs
            [projectId]="projectId()"
            [serverId]="s.id"
            [live]="s.status === 'RUNNING' || transitional()"
          />
        </mf-card>
      }

      <div #clients class="mt-4 scroll-mt-20" id="clients">
        <mf-card
          title="Connect a client"
          icon="plug"
          description="Cursor, Claude, VS Code, Windsurf, Codex — copy the snippet into the client’s MCP settings."
        >
          <mf-client-configs [projectId]="projectId()" [serverId]="s?.id" [(mode)]="configMode" />
        </mf-card>
      </div>
    }
  `,
})
export class BuilderServerTab {
  private readonly api = inject(ServersApi);
  private readonly versionsApi = inject(VersionsApi);
  private readonly credentialsApi = inject(CredentialsApi);
  private readonly context = inject(ProjectContextService);
  private readonly toast = inject(ToastService);

  readonly projectId = input.required<string>();
  /** `?version=` preselects the version to start. */
  readonly version = input<string | undefined>();
  /** `?section=clients` scrolls to the client configurations. */
  readonly section = input<string | undefined>();

  protected readonly caps = computed(() => projectCapabilities(this.context.current()?.myRole));
  protected readonly relative = (iso?: string) => formatRelative(iso);
  protected readonly dateTime = (iso?: string) => formatDateTime(iso);
  protected readonly uptime = formatUptime;
  protected readonly versionLabel = (status: Parameters<typeof versionStatusView>[0]) =>
    versionStatusView(status).label;
  private readonly clientsAnchor = viewChild<ElementRef<HTMLElement>>('clients');

  protected readonly servers = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.api.list(params),
  });
  protected readonly rows = linkedSignal<McpServer[]>(() =>
    this.servers.hasValue() ? this.servers.value() : [],
  );
  private readonly envs = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.credentialsApi.environments(params),
    defaultValue: [],
  });
  protected readonly environments = computed(() =>
    environmentNames([
      ...(this.envs.hasValue() ? this.envs.value() : []),
      ...this.rows().map((s) => ({ name: s.environment })),
    ]),
  );
  protected readonly environmentOptions = computed<SelectOption<string>[]>(() =>
    this.environments().map((e) => ({ value: e, label: e })),
  );
  protected readonly environment = signal(DEFAULT_ENVIRONMENT);
  protected readonly server = computed(
    () => this.rows().find((s) => s.environment === this.environment()) ?? null,
  );
  protected readonly statusView = computed(() => serverStatusView(this.server()?.status));
  protected readonly health = computed(() => healthView(this.server()?.health));
  protected readonly transitional = computed(() => isServerTransitional(this.server()?.status));
  protected readonly running = computed(() => {
    const status = this.server()?.status;
    return !!status && status !== 'STOPPED' && status !== 'FAILED';
  });

  private readonly versions = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.versionsApi.list(params),
    defaultValue: [],
  });
  protected readonly versionOptions = computed<SelectOption<string>[]>(() =>
    (this.versions.hasValue() ? this.versions.value() : [])
      .filter((v) => v.status !== 'REJECTED')
      .map((v) => ({
        value: v.id,
        label: `${v.semver} · v${v.versionNumber} · ${versionStatusView(v.status).label}`,
      })),
  );
  protected readonly versionId = linkedSignal<string>(() => {
    const wanted = this.version();
    const options = this.versionOptions();
    return wanted && options.some((o) => o.value === wanted) ? wanted : (options[0]?.value ?? '');
  });
  protected readonly selectedVersionUnapproved = computed(() => {
    const v = (this.versions.hasValue() ? this.versions.value() : []).find(
      (x) => x.id === this.versionId(),
    );
    return !!v && v.status !== 'APPROVED';
  });

  protected readonly busy = signal<'start' | 'stop' | 'restart' | null>(null);
  protected readonly missing = linkedSignal<string, MissingCredentials | null>({
    source: this.environment,
    computation: () => null,
  });
  protected readonly noVersion = signal(false);
  protected readonly startError = signal<ApiError | null>(null);
  protected readonly configMode = linkedSignal<ConfigMode>(() =>
    this.running() ? 'remote' : 'local',
  );
  private scrolledToClients = false;

  constructor() {
    effect((onCleanup) => {
      const s = this.server();
      if (!s || !isServerTransitional(s.status)) return;
      const handle = setTimeout(() => untracked(() => this.refresh(s)), POLL_MS);
      onCleanup(() => clearTimeout(handle));
    });
    effect(() => {
      const anchor = this.clientsAnchor();
      if (this.section() !== 'clients' || !anchor || this.scrolledToClients) return;
      this.scrolledToClients = true;
      setTimeout(
        () => anchor.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' }),
        150,
      );
    });
  }

  protected start(): void {
    this.busy.set('start');
    this.clearErrors();
    const environment = this.environment();
    this.api
      .start(this.projectId(), { environment, versionId: this.versionId() || undefined })
      .subscribe({
        next: (server) => {
          this.busy.set(null);
          this.upsert(server);
          this.toast.info(
            `Starting the ${environment} server`,
            'Building the image can take a minute the first time.',
          );
          this.context.reload();
        },
        error: (err: unknown) => {
          this.busy.set(null);
          this.handleStartError(ApiError.from(err), environment);
        },
      });
  }

  protected stop(): void {
    const s = this.server();
    if (!s) return;
    this.busy.set('stop');
    this.clearErrors();
    this.api.stop(this.projectId(), s.id).subscribe({
      next: (server) => {
        this.busy.set(null);
        this.upsert(server);
        this.toast.success(`${s.environment} server stopped`);
        this.context.reload();
      },
      error: (err: unknown) => {
        this.busy.set(null);
        this.startError.set(ApiError.from(err));
      },
    });
  }

  protected restart(): void {
    const s = this.server();
    if (!s) return;
    this.busy.set('restart');
    this.clearErrors();
    this.api.restart(this.projectId(), s.id).subscribe({
      next: (server) => {
        this.busy.set(null);
        this.upsert(server);
        this.toast.info('Restarting the server', 'Credentials and variables are re-read on start.');
      },
      error: (err: unknown) => {
        this.busy.set(null);
        this.handleStartError(ApiError.from(err), s.environment);
      },
    });
  }

  private refresh(s: McpServer): void {
    this.api.get(this.projectId(), s.id).subscribe({
      next: (server) => {
        this.upsert(server);
        if (server.status === 'RUNNING' && s.status !== 'RUNNING') {
          this.toast.success(`The ${server.environment} server is running`, server.endpointUrl);
          this.context.reload();
        } else if (server.status === 'FAILED') {
          this.toast.error('The server failed to start', server.lastError);
        }
      },
      error: () => this.servers.reload(),
    });
  }

  private upsert(server: McpServer): void {
    this.rows.update((rows) => {
      const index = rows.findIndex(
        (r) => r.id === server.id || r.environment === server.environment,
      );
      if (index < 0) return [...rows, server];
      const next = [...rows];
      next[index] = server;
      return next;
    });
  }

  private clearErrors(): void {
    this.missing.set(null);
    this.noVersion.set(false);
    this.startError.set(null);
  }

  private handleStartError(e: ApiError, environment: string): void {
    if (e.code === 'missing_credentials') {
      const names = e.problem.missing?.length
        ? e.problem.missing
        : e.fieldErrors.map((f) => f.field);
      this.missing.set({
        environment:
          typeof e.problem['environment'] === 'string' ? e.problem['environment'] : environment,
        names,
      });
    } else if (e.code === 'no_version') {
      this.noVersion.set(true);
    } else {
      this.startError.set(e);
    }
  }
}
