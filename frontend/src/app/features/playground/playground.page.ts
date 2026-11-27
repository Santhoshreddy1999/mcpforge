import { DOCUMENT } from '@angular/common';
import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { EMPTY, Subject, catchError, exhaustMap, filter, merge, timer } from 'rxjs';
import { ApiError } from '../../core/api/api-error';
import { PlaygroundApi } from '../../core/api/playground.api';
import { ServersApi } from '../../core/api/servers.api';
import { ProjectContextService } from '../../core/context/project-context.service';
import type {
  Catalog,
  CreatePlaygroundSession,
  McpServer,
  PlaygroundSession,
  TraceEvent,
} from '../../core/models/api';
import { ToastService } from '../../core/notify/toast.service';
import { formatDuration } from '../../core/util/format';
import { serverStatusView } from '../../core/util/status';
import { BadgeComponent, StatusDotComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CalloutComponent, CardComponent } from '../../shared/ui/card';
import { CopyButtonComponent } from '../../shared/ui/copy-button';
import { InputComponent } from '../../shared/ui/form/input';
import { KeyValueEditorComponent } from '../../shared/ui/form/key-value-editor';
import { SelectComponent, type SelectOption } from '../../shared/ui/form/select';
import { IconComponent } from '../../shared/ui/icon/icon';
import { SkeletonComponent } from '../../shared/ui/misc';
import { PageHeaderComponent } from '../../shared/ui/page-header';
import { ErrorStateComponent } from '../../shared/ui/states';
import { SegmentedComponent, type SegmentOption } from '../../shared/ui/tabs';
import { CatalogListComponent, type CatalogSelection } from './catalog-list';
import { InvokePanelComponent } from './invoke-panel';
import { TracePanelComponent } from './trace-panel';

type Mode = 'managed' | 'remote';
type Transport = 'streamable-http' | 'sse';
type Status = 'disconnected' | 'connecting' | 'connected' | 'expired';

const TRACE_POLL_MS = 2000;
const MAX_TRACE = 1000;

const STATUS_VIEW: Record<
  Status,
  { label: string; tone: 'neutral' | 'info' | 'success' | 'warning'; pulse?: boolean }
> = {
  disconnected: { label: 'Not connected', tone: 'neutral' },
  connecting: { label: 'Connecting…', tone: 'info', pulse: true },
  connected: { label: 'Connected', tone: 'success' },
  expired: { label: 'Session expired', tone: 'warning' },
};

/** `/playground?project=&server=` — an MCP client in the browser, with a live JSON-RPC trace. */
@Component({
  selector: 'mf-playground-page',
  imports: [
    RouterLink,
    BadgeComponent,
    StatusDotComponent,
    ButtonComponent,
    CalloutComponent,
    CardComponent,
    CopyButtonComponent,
    InputComponent,
    KeyValueEditorComponent,
    SelectComponent,
    IconComponent,
    SkeletonComponent,
    PageHeaderComponent,
    ErrorStateComponent,
    SegmentedComponent,
    CatalogListComponent,
    InvokePanelComponent,
    TracePanelComponent,
  ],
  template: `
    <div class="mf-page">
      <mf-page-header
        title="Playground"
        icon="flask-conical"
        description="Talk to an MCP server the way an AI client does: list its catalog, call tools, read resources and render prompts — every JSON-RPC message shows up in the trace."
      >
        <span
          headerActions
          class="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-xs text-fg-muted"
          data-testid="session-status"
          role="status"
        >
          <mf-status-dot [tone]="statusView().tone" [pulse]="!!statusView().pulse" />
          {{ statusView().label }}
        </span>
      </mf-page-header>

      @if (session(); as s) {
        <mf-card class="mt-6" [padded]="false">
          <div class="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
            <div class="flex min-w-0 flex-1 items-start gap-3">
              <span
                class="grid size-9 shrink-0 place-items-center rounded-lg bg-success/12 text-success"
                ><mf-icon name="plug-zap" class="size-4.5"
              /></span>
              <div class="min-w-0">
                <p class="flex flex-wrap items-center gap-2 text-sm font-semibold text-fg">
                  <span data-testid="server-info">{{
                    s.serverInfo.title || s.serverInfo.name
                  }}</span>
                  <mf-badge [mono]="true">v{{ s.serverInfo.version }}</mf-badge>
                  <mf-badge tone="neutral" [mono]="true">MCP {{ s.protocolVersion }}</mf-badge>
                  <mf-badge tone="neutral">{{
                    s.target.kind === 'managed' ? 'Managed server' : 'Remote server'
                  }}</mf-badge>
                </p>
                <p class="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-fg-muted">
                  <span class="truncate font-mono">{{ s.target.url }}</span>
                  <mf-copy-button [text]="s.target.url" label="Copy server URL" size="xs" />
                  <span class="shrink-0 text-fg-subtle">· {{ s.target.transport }}</span>
                </p>
                @if (capabilityNames().length) {
                  <p class="mt-1 flex flex-wrap gap-1">
                    @for (c of capabilityNames(); track c) {
                      <mf-badge tone="accent">{{ c }}</mf-badge>
                    }
                  </p>
                }
              </div>
            </div>
            <div class="flex shrink-0 flex-wrap items-center gap-2">
              @if (pingResult(); as p) {
                <span
                  class="text-xs tabular-nums"
                  [class]="p.ok ? 'text-success' : 'text-danger'"
                  data-testid="ping-result"
                  >{{ p.ok ? 'Pong in ' + duration(p.durationMs) : 'No pong' }}</span
                >
              }
              <button
                mfButton
                size="sm"
                variant="secondary"
                icon="radio"
                type="button"
                [loading]="pinging()"
                (click)="ping(s)"
                data-testid="ping"
              >
                Ping
              </button>
              <button
                mfButton
                size="sm"
                variant="ghost"
                icon="refresh-cw"
                type="button"
                (click)="catalog.reload()"
              >
                Refresh catalog
              </button>
              <button
                mfButton
                size="sm"
                variant="outline"
                icon="unplug"
                type="button"
                (click)="disconnect()"
                data-testid="disconnect"
              >
                Disconnect
              </button>
            </div>
          </div>
          @if (s.instructions) {
            <details class="border-t border-line px-4 py-2 text-xs">
              <summary class="cursor-pointer text-fg-muted hover:text-fg">
                Server instructions
              </summary>
              <p class="mt-2 whitespace-pre-line text-fg-muted">{{ s.instructions }}</p>
            </details>
          }
        </mf-card>

        <div
          class="mt-4 grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[260px_minmax(0,1fr)_380px]"
        >
          <section
            class="mf-card flex max-h-[70vh] min-h-64 flex-col overflow-hidden lg:max-h-[calc(100vh-14rem)]"
            aria-label="Catalog"
          >
            @if (catalog.error()) {
              <mf-error-state
                [compact]="true"
                [error]="catalog.error()"
                title="Catalog couldn’t be loaded"
                (retry)="catalog.reload()"
              />
            } @else if (catalog.hasValue()) {
              <mf-catalog-list
                class="min-h-0 flex-1"
                [catalog]="catalog.value()"
                [(selected)]="selection"
              />
            } @else {
              <div class="space-y-2 p-3">
                @for (i of [1, 2, 3, 4, 5]; track i) {
                  <mf-skeleton class="h-8 w-full" />
                }
              </div>
            }
          </section>

          <section class="mf-card min-w-0 p-5" aria-label="Invoke">
            @if (catalog.hasValue()) {
              <mf-invoke-panel
                [sessionId]="s.sessionId"
                [catalog]="catalog.value()"
                [selection]="selection()"
                (executed)="kickTrace()"
                (sessionLost)="onSessionLost()"
              />
            } @else {
              <mf-skeleton class="h-40 w-full" />
            }
          </section>

          <section
            class="mf-card flex max-h-[70vh] min-h-64 flex-col overflow-hidden lg:col-span-2 xl:col-span-1 xl:max-h-[calc(100vh-14rem)]"
            aria-label="Trace"
          >
            <mf-trace-panel class="min-h-0 flex-1" [events]="trace()" (cleared)="trace.set([])" />
          </section>
        </div>
      } @else {
        <div class="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <mf-card
            title="Connect to a server"
            icon="plug"
            description="Pick a server MCPForge runs for you, or enter the URL of any MCP server reachable from the backend."
          >
            <mf-segmented class="mb-5" [options]="modes" [(value)]="mode" label="Server source" />

            @if (expired()) {
              <mf-callout class="mb-4" tone="warning" title="The session expired"
                >Playground sessions close after 30 minutes without activity. Connect again to
                continue — the trace starts fresh.</mf-callout
              >
            }

            @if (mode() === 'managed') {
              @if (!projectId()) {
                <p class="text-[13px] text-fg-muted">
                  Select a project in the top bar to see its servers.
                </p>
              } @else if (servers.isLoading() && !servers.hasValue()) {
                <mf-skeleton class="h-10 w-full" />
              } @else if (servers.error()) {
                <mf-error-state
                  [compact]="true"
                  [error]="servers.error()"
                  (retry)="servers.reload()"
                />
              } @else if (!runningServers().length) {
                <mf-callout tone="info" title="No running server">
                  Start the project’s sandbox server first; the Playground connects to it over
                  Streamable HTTP.
                  <div class="mt-2">
                    <a
                      mfButton
                      size="sm"
                      icon="play"
                      [routerLink]="['/projects', projectId(), 'builder', 'server']"
                      >Open server controls</a
                    >
                  </div>
                </mf-callout>
              } @else {
                <mf-select
                  label="Server"
                  [options]="serverOptions()"
                  [(value)]="serverId"
                  data-testid="playground-server"
                />
              }
            } @else {
              <div class="space-y-4">
                <div class="grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
                  <mf-input
                    label="Server URL"
                    type="url"
                    placeholder="https://mcp.example.com/mcp"
                    [mono]="true"
                    [(value)]="url"
                    [error]="urlError()"
                    [required]="true"
                    (enter)="connect()"
                    data-testid="remote-url"
                  />
                  <mf-select label="Transport" [options]="transports" [(value)]="transport" />
                </div>
                <mf-key-value-editor
                  label="Headers"
                  [optional]="true"
                  hint="For example Authorization: Bearer … Values are sent with every request and redacted in the trace."
                  keyLabel="Header"
                  keyPlaceholder="Authorization"
                  valuePlaceholder="Bearer …"
                  addLabel="Add header"
                  emptyText="No extra headers."
                  [(value)]="headers"
                />
                <p class="text-xs text-fg-subtle">
                  Remote servers need the Operator role on a project in this organization. The
                  backend refuses private and link-local addresses unless an admin allowed them.
                </p>
              </div>
            }

            @if (connectError(); as e) {
              <mf-callout class="mt-4" tone="danger" [title]="e.title" data-testid="connect-error">
                {{ e.detail }}
                @if (e.code === 'server_not_running' && projectId()) {
                  <a
                    class="mf-link ml-1"
                    [routerLink]="['/projects', projectId(), 'builder', 'server']"
                    >Start the server</a
                  >
                }
              </mf-callout>
            }

            <div cardFooter class="flex justify-end">
              <button
                mfButton
                variant="primary"
                icon="plug-zap"
                type="button"
                [loading]="status() === 'connecting'"
                [disabled]="!canConnect()"
                (click)="connect()"
                data-testid="connect"
              >
                Connect
              </button>
            </div>
          </mf-card>

          <aside
            class="mf-card space-y-3 p-5 text-[13px] text-fg-muted"
            aria-label="About the Playground"
          >
            <h2 class="mf-panel-title">What happens when you connect</h2>
            <ol class="list-decimal space-y-2 pl-4 marker:text-fg-subtle">
              <li>
                MCPForge opens an MCP session and sends
                <code class="font-mono text-fg">initialize</code>.
              </li>
              <li>
                It lists the server’s tools, resources and prompts — the same catalog Claude, Cursor
                or VS Code would see.
              </li>
              <li>
                Calls go through the backend, so the server’s secrets never reach your browser.
              </li>
            </ol>
            <p class="text-xs text-fg-subtle">
              Calls from the Playground count in Monitoring with source “playground”.
            </p>
          </aside>
        </div>
      }
    </div>
  `,
})
export class PlaygroundPage {
  private readonly api = inject(PlaygroundApi);
  private readonly serversApi = inject(ServersApi);
  private readonly context = inject(ProjectContextService);
  private readonly toast = inject(ToastService);
  private readonly document = inject(DOCUMENT);

  readonly project = input<string | undefined>();
  readonly server = input<string | undefined>();

  protected readonly modes: SegmentOption<Mode>[] = [
    { value: 'managed', label: 'Managed server', icon: 'server' },
    { value: 'remote', label: 'Remote URL', icon: 'globe' },
  ];
  protected readonly transports: SelectOption<Transport>[] = [
    { value: 'streamable-http', label: 'Streamable HTTP' },
    { value: 'sse', label: 'SSE (legacy)' },
  ];

  protected readonly projectId = computed(() => this.project() ?? this.context.projectId());
  protected readonly servers = rxResource({
    params: () => this.projectId() ?? undefined,
    stream: ({ params }) => this.serversApi.list(params),
  });
  protected readonly runningServers = computed<McpServer[]>(() =>
    this.servers.hasValue() ? this.servers.value().filter((s) => s.status === 'RUNNING') : [],
  );
  protected readonly serverOptions = computed<SelectOption<string>[]>(() =>
    this.runningServers().map((s) => ({
      value: s.id,
      label: `${s.environment} — ${s.currentVersion ? 'v' + s.currentVersion.semver : serverStatusView(s.status).label}`,
    })),
  );
  protected readonly mode = linkedSignal<Mode>(() =>
    this.server() || this.projectId() ? 'managed' : 'remote',
  );
  protected readonly serverId = linkedSignal<McpServer[], string>({
    source: this.runningServers,
    computation: (running, previous) => {
      const wanted = untracked(() => this.server());
      if (previous && running.some((s) => s.id === previous.value)) return previous.value;
      return running.find((s) => s.id === wanted)?.id ?? running[0]?.id ?? '';
    },
  });
  protected readonly url = signal('');
  protected readonly transport = signal<Transport>('streamable-http');
  protected readonly headers = signal<Record<string, string>>({});

  protected readonly session = signal<PlaygroundSession | null>(null);
  protected readonly status = signal<Status>('disconnected');
  protected readonly expired = computed(() => this.status() === 'expired');
  protected readonly statusView = computed(() => STATUS_VIEW[this.status()]);
  protected readonly connectError = signal<ApiError | null>(null);
  protected readonly urlError = computed(() => {
    const value = this.url().trim();
    if (!value) return null;
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:'
        ? null
        : 'Use an http:// or https:// URL';
    } catch {
      return 'Enter a full URL, e.g. https://mcp.example.com/mcp';
    }
  });
  protected readonly canConnect = computed(() => {
    if (this.status() === 'connecting') return false;
    return this.mode() === 'managed' ? !!this.serverId() : !!this.url().trim() && !this.urlError();
  });

  protected readonly catalog = rxResource({
    params: () => this.session()?.sessionId,
    stream: ({ params }) => this.api.catalog(params),
  });
  protected readonly selection = linkedSignal<Catalog | undefined, CatalogSelection | null>({
    source: () => (this.catalog.hasValue() ? this.catalog.value() : undefined),
    computation: (catalog, previous) => {
      if (!catalog) return previous?.value ?? null;
      const kept = previous?.value;
      if (kept && exists(catalog, kept)) return kept;
      if (catalog.tools.length) return { kind: 'tool', key: catalog.tools[0].name };
      if (catalog.resources.length) return { kind: 'resource', key: catalog.resources[0].uri };
      if (catalog.prompts.length) return { kind: 'prompt', key: catalog.prompts[0].name };
      return null;
    },
  });
  protected readonly capabilityNames = computed(() =>
    Object.keys(this.session()?.capabilities ?? {}).sort(),
  );

  protected readonly trace = signal<TraceEvent[]>([]);
  private lastSeq = 0;
  private readonly traceKick = new Subject<void>();
  protected readonly pinging = signal(false);
  protected readonly pingResult = signal<{ ok: boolean; durationMs: number } | null>(null);
  protected readonly duration = formatDuration;
  private autoConnected = false;

  constructor() {
    effect((onCleanup) => {
      const s = this.session();
      if (!s) return;
      const sub = merge(
        timer(0, TRACE_POLL_MS).pipe(filter(() => this.document.visibilityState !== 'hidden')),
        this.traceKick,
      )
        .pipe(
          exhaustMap(() =>
            this.api.trace(s.sessionId, this.lastSeq || undefined).pipe(catchError(() => EMPTY)),
          ),
        )
        .subscribe(({ events }) => this.appendTrace(events));
      onCleanup(() => sub.unsubscribe());
    });

    effect(() => {
      if (this.autoConnected || !this.server() || this.mode() !== 'managed' || !this.serverId())
        return;
      this.autoConnected = true;
      untracked(() => this.connect());
    });

    inject(DestroyRef).onDestroy(() => {
      const s = this.session();
      if (s) this.api.deleteSession(s.sessionId).subscribe({ error: () => undefined });
    });
  }

  protected connect(): void {
    if (!this.canConnect()) return;
    let body: CreatePlaygroundSession;
    if (this.mode() === 'managed') {
      body = { projectId: this.projectId() ?? undefined, serverId: this.serverId() };
    } else {
      const headers = Object.fromEntries(Object.entries(this.headers()).filter(([k]) => k.trim()));
      body = {
        url: this.url().trim(),
        transport: this.transport(),
        ...(Object.keys(headers).length ? { headers } : {}),
      };
    }
    this.status.set('connecting');
    this.connectError.set(null);
    this.api.createSession(body).subscribe({
      next: (session) => {
        this.trace.set([]);
        this.lastSeq = 0;
        this.pingResult.set(null);
        this.session.set(session);
        this.status.set('connected');
      },
      error: (err: unknown) => {
        this.status.set('disconnected');
        this.connectError.set(ApiError.from(err));
      },
    });
  }

  protected disconnect(): void {
    const s = this.session();
    this.session.set(null);
    this.status.set('disconnected');
    if (s) this.api.deleteSession(s.sessionId).subscribe({ error: () => undefined });
  }

  protected onSessionLost(): void {
    this.session.set(null);
    this.status.set('expired');
    this.toast.warning('Playground session expired', 'Connect again to continue.');
  }

  protected ping(s: PlaygroundSession): void {
    this.pinging.set(true);
    this.api.ping(s.sessionId).subscribe({
      next: (result) => {
        this.pinging.set(false);
        this.pingResult.set(result);
        this.kickTrace();
      },
      error: (err: unknown) => {
        this.pinging.set(false);
        const e = ApiError.from(err);
        if (e.status === 404 || e.status === 410) this.onSessionLost();
        else this.pingResult.set({ ok: false, durationMs: 0 });
      },
    });
  }

  protected kickTrace(): void {
    this.traceKick.next();
  }

  private appendTrace(events: TraceEvent[]): void {
    const fresh = events.filter((e) => e.seq > this.lastSeq);
    if (!fresh.length) return;
    this.lastSeq = Math.max(this.lastSeq, ...fresh.map((e) => e.seq));
    this.trace.update((list) => [...list, ...fresh].slice(-MAX_TRACE));
  }
}

function exists(catalog: Catalog, selection: CatalogSelection): boolean {
  switch (selection.kind) {
    case 'tool':
      return catalog.tools.some((t) => t.name === selection.key);
    case 'resource':
      return catalog.resources.some((r) => r.uri === selection.key);
    case 'template':
      return catalog.resourceTemplates.some((r) => r.uriTemplate === selection.key);
    case 'prompt':
      return catalog.prompts.some((p) => p.name === selection.key);
  }
}
