import {
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { MonitoringApi } from '../../core/api/monitoring.api';
import { ProjectContextService } from '../../core/context/project-context.service';
import type {
  ExecutionSource,
  ExecutionStatus,
  ExecutionLog,
  Range,
  ToolStats,
} from '../../core/models/api';
import {
  formatDuration,
  formatInteger,
  formatPercent,
  formatRelative,
  formatUptime,
} from '../../core/util/format';
import { healthView, serverStatusView } from '../../core/util/status';
import { AreaChartComponent } from '../../shared/charts/area-chart';
import { BadgeComponent, StatusDotComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CardComponent } from '../../shared/ui/card';
import {
  CellDefDirective,
  DataTableComponent,
  type Column,
  type SortState,
} from '../../shared/ui/data-table';
import { SkeletonComponent } from '../../shared/ui/misc';
import { PageHeaderComponent, type Crumb } from '../../shared/ui/page-header';
import { EmptyStateComponent, ErrorStateComponent } from '../../shared/ui/states';
import { SegmentedComponent, TabsComponent, type TabItem } from '../../shared/ui/tabs';
import { ExecutionExplorerComponent, type ExecutionFilters } from './execution-explorer';
import {
  MONITORING_LINKS,
  MonitoringKpisComponent,
  RANGE_LABEL,
  RANGE_OPTIONS,
  errorRateTone,
  executionSeries,
  executionStatusView,
  latencySeries,
  parseRange,
} from './monitoring-shared';

type View = 'overview' | 'executions';
const STATUSES = new Set<ExecutionStatus>(['SUCCESS', 'ERROR', 'DENIED', 'TIMEOUT']);
const SOURCES = new Set<ExecutionSource>(['playground', 'runtime', 'telemetry', 'test']);

/** `/monitoring/projects/:projectId?range=&view=executions&status=&target=` */
@Component({
  selector: 'mf-project-monitoring-page',
  imports: [
    RouterLink,
    AreaChartComponent,
    BadgeComponent,
    StatusDotComponent,
    ButtonComponent,
    CardComponent,
    CellDefDirective,
    DataTableComponent,
    SkeletonComponent,
    PageHeaderComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    SegmentedComponent,
    TabsComponent,
    MonitoringKpisComponent,
    ExecutionExplorerComponent,
  ],
  template: `
    <div class="mf-page">
      <mf-page-header
        [title]="projectName()"
        icon="activity"
        [breadcrumbs]="crumbs()"
        description="Calls, latency and errors per tool, plus the health of this project’s servers."
      >
        <ng-container headerActions>
          <a
            mfButton
            size="sm"
            variant="ghost"
            icon="external-link"
            [href]="links.grafana"
            target="_blank"
            rel="noopener"
            >Grafana</a
          >
          <a
            mfButton
            size="sm"
            variant="ghost"
            icon="flask-conical"
            routerLink="/playground"
            [queryParams]="{ project: projectId() }"
            >Playground</a
          >
        </ng-container>
      </mf-page-header>

      <mf-tabs class="mt-5 block" [tabs]="tabs" [(active)]="view" label="Monitoring views" />

      @if (view() === 'executions') {
        <div class="mt-5">
          <mf-execution-explorer [projectId]="projectId()" [(filters)]="filters" />
        </div>
      } @else {
        <div class="mt-5 flex flex-wrap items-center gap-3">
          <mf-segmented
            [options]="ranges"
            [(value)]="range"
            label="Time range"
            data-testid="monitoring-range"
          />
          <span class="text-xs text-fg-subtle">Showing the {{ rangeLabel() }}</span>
        </div>

        @if (data.error() && !data.hasValue()) {
          <mf-card class="mt-4"
            ><mf-error-state
              [error]="data.error()"
              title="Monitoring data couldn’t be loaded"
              (retry)="data.reload()"
          /></mf-card>
        } @else if (!data.hasValue()) {
          <div class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            @for (i of [1, 2, 3, 4, 5]; track i) {
              <mf-skeleton class="h-28" />
            }
          </div>
          <mf-skeleton class="mt-4 h-72 w-full" />
        } @else {
          @let m = data.value();
          <div class="transition-opacity" [class.opacity-60]="data.isLoading()">
            <mf-monitoring-kpis class="mt-4" [totals]="m.totals" [series]="m.series" />

            <div class="mt-4 grid gap-4 lg:grid-cols-2">
              <mf-card
                title="Executions"
                icon="activity"
                [description]="'Calls and errors, ' + rangeLabel()"
              >
                @if (m.totals.executions > 0) {
                  <mf-area-chart
                    [series]="series()"
                    [height]="220"
                    [ariaLabel]="'Executions and errors over the ' + rangeLabel()"
                  />
                } @else {
                  <mf-empty-state
                    [compact]="true"
                    icon="activity"
                    title="No calls in this range"
                    description="Call a tool from the Playground or connect an AI client to the server."
                  />
                }
              </mf-card>
              <mf-card title="Latency" icon="timer" description="Average duration per bucket">
                @if (m.totals.executions > 0) {
                  <mf-area-chart
                    [series]="latency()"
                    [height]="220"
                    [formatValue]="duration"
                    [ariaLabel]="'Average latency over the ' + rangeLabel()"
                  />
                } @else {
                  <mf-empty-state
                    [compact]="true"
                    icon="timer"
                    title="No latency data"
                    description="Latency is measured from the server’s point of view for every call."
                  />
                }
              </mf-card>
            </div>

            <mf-card
              class="mt-4"
              title="Tools, resources and prompts"
              icon="wrench"
              [padded]="false"
            >
              @if (m.tools.length) {
                <mf-data-table
                  [columns]="toolColumns"
                  [rows]="sortedTools()"
                  [trackBy]="trackTool"
                  [(sort)]="toolSort"
                  [rowClickable]="true"
                  (rowClick)="showExecutions($event.target)"
                  caption="Per-target statistics"
                  data-testid="tool-stats"
                >
                  <ng-template mfCell="target" [mfCellOf]="sortedTools()" let-row>
                    <span class="font-mono text-fg">{{ row.target }}</span>
                    <span class="ml-1.5 text-2xs text-fg-subtle">{{ row.kind }}</span>
                  </ng-template>
                  <ng-template mfCell="errorRate" [mfCellOf]="sortedTools()" let-row>
                    <mf-badge [tone]="rateTone(row.errorRate)">{{
                      percent(row.errorRate)
                    }}</mf-badge>
                  </ng-template>
                </mf-data-table>
              } @else {
                <mf-empty-state
                  [compact]="true"
                  icon="wrench"
                  title="No calls yet"
                  [description]="
                    'None of this project’s tools were called in the ' + rangeLabel() + '.'
                  "
                />
              }
            </mf-card>

            <div class="mt-4 grid gap-4 lg:grid-cols-2">
              <mf-card title="Servers" icon="server" [padded]="false">
                @if (m.servers.length) {
                  <ul class="divide-y divide-line" data-testid="server-health">
                    @for (s of m.servers; track s.serverId) {
                      @let h = health(s.health);
                      <li class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                        <span class="inline-flex min-w-0 flex-1 items-center gap-2">
                          <mf-status-dot [tone]="h.tone" [pulse]="!!h.pulse" />
                          <span class="text-[13px] font-medium text-fg">{{ s.environment }}</span>
                          <mf-badge [tone]="serverView(s.status).tone">{{
                            serverView(s.status).label
                          }}</mf-badge>
                        </span>
                        <span class="text-xs text-fg-muted tabular-nums">
                          {{ h.label }}
                          @if (s.uptimeSeconds) {
                            · up {{ uptime(s.uptimeSeconds) }}
                          }
                          @if (s.memoryMb !== undefined && s.memoryMb !== null) {
                            · {{ int(s.memoryMb) }} MB
                          }
                          @if (s.cpuPercent !== undefined && s.cpuPercent !== null) {
                            · {{ s.cpuPercent.toFixed(1) }}% CPU
                          }
                        </span>
                        @if (s.lastHealthAt) {
                          <span class="w-full text-2xs text-fg-subtle"
                            >Last health check {{ relative(s.lastHealthAt) }}</span
                          >
                        }
                      </li>
                    }
                  </ul>
                } @else {
                  <mf-empty-state
                    [compact]="true"
                    icon="server"
                    title="No servers"
                    description="Start the sandbox server to collect health data."
                  >
                    <a
                      mfButton
                      size="sm"
                      icon="play"
                      [routerLink]="['/projects', projectId(), 'builder', 'server']"
                      >Server controls</a
                    >
                  </mf-empty-state>
                }
              </mf-card>

              <mf-card title="Recent errors" icon="circle-alert" [padded]="false">
                @if (m.recentErrors.length) {
                  <ul class="divide-y divide-line" data-testid="recent-errors">
                    @for (e of m.recentErrors.slice(0, 8); track e.id) {
                      <li>
                        <button
                          type="button"
                          class="block w-full px-4 py-2.5 text-left transition-colors hover:bg-elevated/50"
                          (click)="showError(e)"
                        >
                          <span class="flex items-center gap-2">
                            <mf-badge [tone]="statusView(e.status).tone">{{
                              statusView(e.status).label
                            }}</mf-badge>
                            <span class="min-w-0 flex-1 truncate font-mono text-xs text-fg">{{
                              e.target
                            }}</span>
                            <span class="shrink-0 text-2xs text-fg-subtle">{{
                              relative(e.createdAt)
                            }}</span>
                          </span>
                          @if (e.errorMessage) {
                            <span class="mt-0.5 line-clamp-2 block text-xs text-fg-muted"
                              >{{ e.errorCode ? e.errorCode + ': ' : '' }}{{ e.errorMessage }}</span
                            >
                          }
                        </button>
                      </li>
                    }
                  </ul>
                } @else {
                  <mf-empty-state
                    [compact]="true"
                    icon="circle-check"
                    title="No errors"
                    [description]="'Nothing failed in the ' + rangeLabel() + '.'"
                  />
                }
              </mf-card>
            </div>
          </div>
        }
      }
    </div>
  `,
})
export class ProjectMonitoringPage {
  private readonly api = inject(MonitoringApi);
  private readonly context = inject(ProjectContextService);
  private readonly router = inject(Router);

  readonly projectId = input.required<string>();
  readonly rangeParam = input<string | undefined>(undefined, { alias: 'range' });
  readonly viewParam = input<string | undefined>(undefined, { alias: 'view' });
  readonly status = input<string | undefined>();
  readonly source = input<string | undefined>();
  readonly target = input<string | undefined>();

  protected readonly tabs: TabItem<View>[] = [
    { id: 'overview', label: 'Overview', icon: 'chart-line' },
    { id: 'executions', label: 'Execution log', icon: 'scroll-text' },
  ];
  protected readonly view = linkedSignal<View>(() =>
    this.viewParam() === 'executions' ? 'executions' : 'overview',
  );
  protected readonly ranges = RANGE_OPTIONS;
  protected readonly range = linkedSignal<Range>(() => parseRange(this.rangeParam()));
  protected readonly rangeLabel = computed(() => RANGE_LABEL[this.range()]);
  /** Seeded from the URL per project only; the URL then follows the filters, not the reverse. */
  protected readonly filters = linkedSignal<string, ExecutionFilters>({
    source: this.projectId,
    computation: () =>
      untracked(() => {
        const status = this.status() as ExecutionStatus | undefined;
        const source = this.source() as ExecutionSource | undefined;
        return {
          status: status && STATUSES.has(status) ? status : '',
          source: source && SOURCES.has(source) ? source : '',
          target: this.target() ?? '',
        };
      }),
  });
  protected readonly links = MONITORING_LINKS;

  protected readonly data = rxResource({
    params: () => ({ projectId: this.projectId(), range: this.range() }),
    stream: ({ params }) => this.api.project(params.projectId, params.range),
  });
  protected readonly series = computed(() =>
    executionSeries(this.data.hasValue() ? this.data.value().series : []),
  );
  protected readonly latency = computed(() =>
    latencySeries(this.data.hasValue() ? this.data.value().series : []),
  );

  protected readonly projectName = computed(() => {
    const p = this.context.current();
    return p && p.id === this.projectId() ? p.name : 'Project monitoring';
  });
  protected readonly crumbs = computed<Crumb[]>(() => [
    { label: 'Monitoring', link: '/monitoring' },
    { label: this.projectName() },
  ]);

  protected readonly toolSort = signal<SortState | null>({ key: 'executions', direction: 'desc' });
  protected readonly toolColumns: Column<ToolStats>[] = [
    { key: 'target', label: 'Target', sortable: true, mobile: 'title' },
    {
      key: 'executions',
      label: 'Calls',
      sortable: true,
      align: 'right',
      width: '100px',
      value: (r) => formatInteger(r.executions),
    },
    { key: 'errorRate', label: 'Error rate', sortable: true, align: 'right', width: '110px' },
    {
      key: 'avgDurationMs',
      label: 'Avg',
      sortable: true,
      align: 'right',
      width: '90px',
      value: (r) => formatDuration(r.avgDurationMs),
    },
    {
      key: 'p95DurationMs',
      label: 'p95',
      sortable: true,
      align: 'right',
      width: '90px',
      value: (r) => formatDuration(r.p95DurationMs),
    },
    {
      key: 'lastExecutedAt',
      label: 'Last call',
      width: '120px',
      showFrom: 'lg',
      value: (r) => (r.lastExecutedAt ? formatRelative(r.lastExecutedAt) : '—'),
    },
  ];
  protected readonly sortedTools = computed(() => {
    const tools = this.data.hasValue() ? [...this.data.value().tools] : [];
    const sort = this.toolSort();
    if (!sort) return tools;
    const key = sort.key as keyof ToolStats;
    const dir = sort.direction === 'asc' ? 1 : -1;
    return tools.sort((a, b) => {
      const x = a[key] ?? '';
      const y = b[key] ?? '';
      return (
        (typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y))) * dir
      );
    });
  });

  protected readonly serverView = serverStatusView;
  protected readonly health = healthView;
  protected readonly statusView = executionStatusView;
  protected readonly rateTone = errorRateTone;
  protected readonly percent = (r: number) => formatPercent(r);
  protected readonly relative = (iso: string) => formatRelative(iso);
  protected readonly duration = formatDuration;
  protected readonly uptime = formatUptime;
  protected readonly int = formatInteger;
  protected readonly trackTool = (row: ToolStats) => `${row.kind}:${row.target}`;

  constructor() {
    effect(() => {
      const view = this.view();
      const range = this.range();
      const f = this.filters();
      const executions = view === 'executions';
      const queryParams = {
        view: executions ? 'executions' : null,
        range: range === '24h' ? null : range,
        status: executions && f.status ? f.status : null,
        source: executions && f.source ? f.source : null,
        target: executions && f.target.trim() ? f.target.trim() : null,
      };
      untracked(
        () =>
          void this.router.navigate([], {
            queryParams,
            queryParamsHandling: 'merge',
            replaceUrl: true,
          }),
      );
    });
  }

  protected showExecutions(target: string): void {
    this.filters.set({ status: '', source: '', target });
    this.view.set('executions');
  }

  protected showError(e: ExecutionLog): void {
    this.filters.set({ status: e.status, source: '', target: e.target });
    this.view.set('executions');
  }
}
