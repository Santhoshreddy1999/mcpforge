import { Component, computed, effect, inject, input, linkedSignal, untracked } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { MonitoringApi } from '../../core/api/monitoring.api';
import { OrgContextService } from '../../core/context/org-context.service';
import type { MonitoringOverview, Range } from '../../core/models/api';
import {
  formatDuration,
  formatInteger,
  formatPercent,
  formatRelative,
} from '../../core/util/format';
import { healthView, serverStatusView } from '../../core/util/status';
import { AreaChartComponent } from '../../shared/charts/area-chart';
import { BadgeComponent, StatusDotComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CardComponent } from '../../shared/ui/card';
import { CellDefDirective, DataTableComponent, type Column } from '../../shared/ui/data-table';
import { SkeletonComponent } from '../../shared/ui/misc';
import { PageHeaderComponent } from '../../shared/ui/page-header';
import { EmptyStateComponent, ErrorStateComponent } from '../../shared/ui/states';
import { SegmentedComponent } from '../../shared/ui/tabs';
import {
  MONITORING_LINKS,
  MonitoringKpisComponent,
  RANGE_LABEL,
  RANGE_OPTIONS,
  errorRateTone,
  executionSeries,
  executionStatusView,
  parseRange,
} from './monitoring-shared';

type ProjectRow = MonitoringOverview['projects'][number];

/** `/monitoring?range=` — organization-wide execution metrics and server health. */
@Component({
  selector: 'mf-monitoring-page',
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
    MonitoringKpisComponent,
  ],
  template: `
    <div class="mf-page">
      <mf-page-header
        title="Monitoring"
        icon="activity"
        description="Every tool, resource and prompt call your MCP servers handle — from AI clients, the Playground and tests — with latency, errors and server health."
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
            icon="external-link"
            [href]="links.prometheus"
            target="_blank"
            rel="noopener"
            >Prometheus</a
          >
        </ng-container>
      </mf-page-header>

      <div class="mt-6 flex flex-wrap items-center gap-3">
        <mf-segmented
          [options]="ranges"
          [(value)]="range"
          label="Time range"
          data-testid="monitoring-range"
        />
        <span class="text-xs text-fg-subtle">Showing the {{ rangeLabel() }}</span>
      </div>

      @if (overview.error() && !overview.hasValue()) {
        <mf-card class="mt-4"
          ><mf-error-state
            [error]="overview.error()"
            title="Monitoring data couldn’t be loaded"
            (retry)="overview.reload()"
        /></mf-card>
      } @else if (!overview.hasValue()) {
        <div class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          @for (i of [1, 2, 3, 4, 5]; track i) {
            <mf-skeleton class="h-28" />
          }
        </div>
        <mf-skeleton class="mt-4 h-72 w-full" />
      } @else {
        @let o = overview.value();
        <div class="transition-opacity" [class.opacity-60]="overview.isLoading()">
          <mf-monitoring-kpis class="mt-4" [totals]="o.totals" [series]="o.series" />

          <div class="mt-4 grid gap-4 lg:grid-cols-3">
            <mf-card
              class="lg:col-span-2"
              title="Executions"
              icon="activity"
              [description]="'Calls and errors, ' + rangeLabel()"
            >
              @if (o.totals.executions > 0) {
                <mf-area-chart
                  [series]="series()"
                  [height]="240"
                  [ariaLabel]="'Executions and errors over the ' + rangeLabel()"
                />
              } @else {
                <mf-empty-state
                  [compact]="true"
                  icon="activity"
                  title="No calls in this range"
                  description="Executions appear once an AI client, the Playground or a tool test calls your servers."
                >
                  <a mfButton size="sm" icon="flask-conical" routerLink="/playground"
                    >Open the Playground</a
                  >
                </mf-empty-state>
              }
            </mf-card>

            <mf-card title="Server health" icon="heart-pulse" [padded]="false">
              @if (o.servers.length) {
                <ul class="divide-y divide-line" data-testid="server-health">
                  @for (s of o.servers; track s.serverId) {
                    @let h = health(s.health);
                    <li>
                      <a
                        [routerLink]="['/projects', s.projectId, 'builder', 'server']"
                        class="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-elevated/50"
                      >
                        <mf-status-dot [tone]="h.tone" [pulse]="!!h.pulse" />
                        <span class="min-w-0 flex-1">
                          <span class="block truncate text-[13px] font-medium text-fg">{{
                            s.projectName
                          }}</span>
                          <span class="block text-2xs text-fg-subtle"
                            >{{ s.environment }} · {{ serverView(s.status).label }}</span
                          >
                        </span>
                        <span class="shrink-0 text-right text-2xs text-fg-subtle">
                          {{ h.label }}
                          @if (s.lastHealthAt) {
                            <span class="block">{{ relative(s.lastHealthAt) }}</span>
                          }
                        </span>
                      </a>
                    </li>
                  }
                </ul>
              } @else {
                <mf-empty-state
                  [compact]="true"
                  icon="server"
                  title="No servers running"
                  description="Start a sandbox server or deploy to managed Docker to see health checks here."
                />
              }
            </mf-card>
          </div>

          <div class="mt-4 grid gap-4 lg:grid-cols-3">
            <mf-card
              class="lg:col-span-2"
              title="Projects"
              icon="folder-kanban"
              [padded]="false"
              description="Select a project for per-tool statistics and the execution log."
            >
              @if (o.projects.length) {
                <mf-data-table
                  [columns]="projectColumns"
                  [rows]="o.projects"
                  [trackBy]="trackProject"
                  [rowClickable]="true"
                  (rowClick)="openProject($event)"
                  caption="Projects"
                  data-testid="monitoring-projects"
                >
                  <ng-template mfCell="projectName" [mfCellOf]="o.projects" let-row>
                    <span class="font-medium text-fg">{{ row.projectName }}</span>
                  </ng-template>
                  <ng-template mfCell="errorRate" [mfCellOf]="o.projects" let-row>
                    @let rate = row.executions ? row.errors / row.executions : 0;
                    <mf-badge [tone]="rateTone(rate)">{{ percent(rate) }}</mf-badge>
                  </ng-template>
                  <ng-template mfCell="server" [mfCellOf]="o.projects" let-row>
                    <span class="inline-flex items-center gap-1.5 text-fg-muted"
                      ><mf-status-dot [tone]="serverView(row.serverStatus).tone" />{{
                        serverView(row.serverStatus).label
                      }}</span
                    >
                  </ng-template>
                </mf-data-table>
              } @else {
                <mf-empty-state
                  [compact]="true"
                  icon="folder-kanban"
                  title="No projects yet"
                  description="Create a project to start collecting metrics."
                >
                  <a mfButton size="sm" variant="primary" icon="plus" routerLink="/projects/new"
                    >New project</a
                  >
                </mf-empty-state>
              }
            </mf-card>

            <mf-card title="Recent errors" icon="circle-alert" [padded]="false">
              @if (o.recentErrors.length) {
                <ul class="divide-y divide-line" data-testid="recent-errors">
                  @for (e of o.recentErrors.slice(0, 8); track e.id) {
                    <li>
                      <a
                        [routerLink]="['/monitoring/projects', e.projectId]"
                        [queryParams]="{ view: 'executions', status: e.status, target: e.target }"
                        class="block px-4 py-2.5 transition-colors hover:bg-elevated/50"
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
                      </a>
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

          <p class="mt-6 text-xs text-fg-subtle">
            The backend exports Prometheus metrics at
            <code class="font-mono text-fg-muted">/actuator/prometheus</code> (<code
              class="font-mono"
              >mcpforge_executions_total</code
            >, <code class="font-mono">mcpforge_execution_duration_seconds</code>,
            <code class="font-mono">mcpforge_servers</code>); the bundled Grafana dashboards read
            them.
          </p>
        </div>
      }
    </div>
  `,
})
export class MonitoringPage {
  private readonly api = inject(MonitoringApi);
  private readonly org = inject(OrgContextService);
  private readonly router = inject(Router);

  readonly rangeParam = input<string | undefined>(undefined, { alias: 'range' });

  protected readonly ranges = RANGE_OPTIONS;
  protected readonly range = linkedSignal<Range>(() => parseRange(this.rangeParam()));
  protected readonly rangeLabel = computed(() => RANGE_LABEL[this.range()]);
  protected readonly links = MONITORING_LINKS;

  protected readonly overview = rxResource({
    params: () => ({ range: this.range(), organizationId: this.org.currentId() }),
    stream: ({ params }) => this.api.overview(params.range, params.organizationId),
  });
  protected readonly series = computed(() =>
    executionSeries(this.overview.hasValue() ? this.overview.value().series : []),
  );

  protected readonly projectColumns: Column<ProjectRow>[] = [
    { key: 'projectName', label: 'Project', mobile: 'title' },
    {
      key: 'executions',
      label: 'Executions',
      align: 'right',
      width: '120px',
      value: (r) => formatInteger(r.executions),
    },
    { key: 'errorRate', label: 'Error rate', align: 'right', width: '110px' },
    {
      key: 'avgDurationMs',
      label: 'Avg latency',
      align: 'right',
      width: '120px',
      value: (r) => formatDuration(r.avgDurationMs),
    },
    { key: 'server', label: 'Server', width: '140px', showFrom: 'lg' },
  ];

  protected readonly serverView = serverStatusView;
  protected readonly health = healthView;
  protected readonly statusView = executionStatusView;
  protected readonly rateTone = errorRateTone;
  protected readonly percent = (r: number) => formatPercent(r);
  protected readonly relative = (iso: string) => formatRelative(iso);
  protected readonly trackProject = (row: ProjectRow) => row.projectId;

  constructor() {
    effect(() => {
      const range = this.range();
      untracked(
        () =>
          void this.router.navigate([], {
            queryParams: { range: range === '24h' ? null : range },
            queryParamsHandling: 'merge',
            replaceUrl: true,
          }),
      );
    });
  }

  protected openProject(row: ProjectRow): void {
    void this.router.navigate(['/monitoring/projects', row.projectId], {
      queryParams: { range: this.range() === '24h' ? null : this.range() },
    });
  }
}
