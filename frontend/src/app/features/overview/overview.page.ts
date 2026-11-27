import { Component, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { DashboardApi } from '../../core/api/dashboard.api';
import { SessionService } from '../../core/auth/session.service';
import { OrgContextService } from '../../core/context/org-context.service';
import type { DashboardResponse } from '../../core/models/api';
import {
  formatCompact,
  formatDuration,
  formatInteger,
  formatPercent,
  formatRelative,
} from '../../core/util/format';
import { deploymentStatusView, serverStatusView, versionStatusView } from '../../core/util/status';
import type { ChartSeries } from '../../shared/charts/area-chart';
import { AreaChartComponent } from '../../shared/charts/area-chart';
import { DonutComponent, type DonutSegment } from '../../shared/charts/small-charts';
import { ActivityFeedComponent } from '../../shared/ui/activity-feed';
import { BadgeComponent, StatusDotComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CardComponent } from '../../shared/ui/card';
import { IconComponent } from '../../shared/ui/icon/icon';
import type { IconName } from '../../shared/ui/icon/icons';
import { SkeletonComponent } from '../../shared/ui/misc';
import { PageHeaderComponent } from '../../shared/ui/page-header';
import { StatComponent } from '../../shared/ui/stat';
import { EmptyStateComponent, ErrorStateComponent } from '../../shared/ui/states';

interface StartOption {
  icon: IconName;
  title: string;
  text: string;
  mode: 'wizard' | 'template' | 'ai' | 'import';
}

@Component({
  selector: 'mf-overview-page',
  imports: [
    RouterLink,
    PageHeaderComponent,
    ButtonComponent,
    CardComponent,
    StatComponent,
    AreaChartComponent,
    DonutComponent,
    ActivityFeedComponent,
    BadgeComponent,
    StatusDotComponent,
    IconComponent,
    SkeletonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
  ],
  template: `
    <div class="mf-page">
      <mf-page-header [title]="greeting()" [description]="subtitle()">
        <ng-container headerActions>
          <a mfButton routerLink="/monitoring" icon="activity" variant="secondary">Monitoring</a>
          <a
            mfButton
            routerLink="/projects/new"
            icon="plus"
            variant="primary"
            data-testid="new-project"
            >New project</a
          >
        </ng-container>
      </mf-page-header>

      @if (dashboard.isLoading() && !dashboard.hasValue()) {
        <div
          class="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4"
          aria-busy="true"
          aria-label="Loading dashboard"
        >
          @for (i of [1, 2, 3, 4, 5, 6, 7, 8]; track i) {
            <mf-skeleton class="h-[104px]" />
          }
        </div>
        <div class="mt-4 grid gap-4 lg:grid-cols-3">
          <mf-skeleton class="h-72 lg:col-span-2" />
          <mf-skeleton class="h-72" />
        </div>
      } @else if (dashboard.error()) {
        <mf-card class="mt-6">
          <mf-error-state
            [error]="dashboard.error()"
            title="The dashboard couldn’t be loaded"
            (retry)="dashboard.reload()"
          />
        </mf-card>
      } @else if (data(); as d) {
        @if (d.totals.projects === 0) {
          <section class="mf-card relative mt-6 overflow-hidden" data-testid="onboarding">
            <div
              class="mf-grid-bg pointer-events-none absolute inset-0 opacity-60"
              aria-hidden="true"
            ></div>
            <div class="relative px-6 pt-10 pb-8 sm:px-10">
              <mf-empty-state
                icon="anvil"
                title="Build your first MCP server"
                description="An MCP server exposes tools (actions), resources (readable data) and prompts to AI clients such as Claude, Cursor or VS Code. Start from a guided wizard, a template, a plain-English description or an existing manifest."
              >
                <a mfButton variant="primary" icon="plus" routerLink="/projects/new"
                  >Create a project</a
                >
              </mf-empty-state>
              <div class="mx-auto mt-2 grid max-w-4xl gap-3 sm:grid-cols-2 lg:grid-cols-4">
                @for (option of startOptions; track option.mode) {
                  <a
                    [routerLink]="['/projects/new']"
                    [queryParams]="{ mode: option.mode }"
                    class="group rounded-lg border border-line bg-surface/80 p-4 transition-colors duration-150 hover:border-accent/50 hover:bg-elevated/60"
                  >
                    <mf-icon [name]="option.icon" class="size-4 text-accent-text" />
                    <p class="mt-3 text-[13px] font-medium text-fg">{{ option.title }}</p>
                    <p class="mt-1 text-xs leading-relaxed text-fg-muted">{{ option.text }}</p>
                  </a>
                }
              </div>
            </div>
          </section>
        }

        <section class="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Key metrics">
          <mf-stat
            data-testid="kpi-projects"
            label="Projects"
            icon="folder-kanban"
            [value]="int(d.totals.projects)"
            [hint]="int(d.totals.tools) + ' tools · ' + int(d.totals.enabledTools) + ' enabled'"
          />
          <mf-stat
            data-testid="kpi-servers"
            label="Running servers"
            icon="server"
            [tone]="d.totals.unhealthyServers > 0 ? 'warning' : 'success'"
            [value]="int(d.totals.runningServers) + ' / ' + int(d.totals.servers)"
            [hint]="
              d.totals.unhealthyServers > 0
                ? int(d.totals.unhealthyServers) + ' unhealthy'
                : int(d.totals.healthyServers) + ' healthy'
            "
          />
          <mf-stat
            data-testid="kpi-executions"
            label="Executions · 24h"
            icon="zap"
            tone="accent"
            [value]="compact(d.totals.executions24h)"
            [hint]="int(d.totals.failedExecutions24h) + ' failed'"
            [trend]="executionTrend()"
          />
          <mf-stat
            data-testid="kpi-error-rate"
            label="Error rate · 24h"
            icon="circle-alert"
            [tone]="
              d.totals.errorRate24h > 0.05
                ? 'danger'
                : d.totals.errorRate24h > 0.01
                  ? 'warning'
                  : 'success'
            "
            [value]="percent(d.totals.errorRate24h)"
            [trend]="errorTrend()"
            trendTone="danger"
          />
          <mf-stat
            data-testid="kpi-latency"
            label="Avg latency · 24h"
            icon="timer"
            [value]="duration(d.totals.avgDurationMs24h)"
            hint="Across all tool calls"
          />
          <mf-stat
            data-testid="kpi-tools"
            label="Tools"
            icon="wrench"
            [value]="int(d.totals.tools)"
            [hint]="int(d.totals.enabledTools) + ' enabled'"
          />
          <a routerLink="/tools" [queryParams]="{ approval: 'pending' }" class="block rounded-lg">
            <mf-stat
              data-testid="kpi-approvals"
              class="h-full transition-colors hover:border-line-strong"
              label="Pending approvals"
              icon="shield-alert"
              [tone]="d.totals.pendingApprovals > 0 ? 'warning' : 'neutral'"
              [value]="int(d.totals.pendingApprovals)"
              hint="Write tools awaiting an admin"
            />
          </a>
          <a routerLink="/deployments" class="block rounded-lg">
            <mf-stat
              data-testid="kpi-deployments"
              class="h-full transition-colors hover:border-line-strong"
              label="Active deployments"
              icon="rocket"
              [value]="int(d.totals.activeDeployments)"
              hint="Running or artifacts ready"
            />
          </a>
        </section>

        <section class="mt-4 grid gap-4 lg:grid-cols-3">
          <mf-card
            class="lg:col-span-2"
            title="Tool executions"
            description="Last 24 hours, hourly"
            icon="activity"
          >
            <a cardActions routerLink="/monitoring" class="mf-link text-xs">Open monitoring</a>
            @if (hasExecutions()) {
              <mf-area-chart
                [series]="series()"
                [height]="230"
                ariaLabel="Tool executions and errors over the last 24 hours"
              />
            } @else {
              <mf-empty-state
                [compact]="true"
                icon="activity"
                title="No tool calls yet"
                description="Executions appear here once an AI client or the Playground calls one of your tools."
              >
                <a mfButton size="sm" routerLink="/playground" icon="flask-conical"
                  >Open the Playground</a
                >
              </mf-empty-state>
            }
          </mf-card>

          <mf-card
            title="Server health"
            description="Development and deployed servers"
            icon="heart-pulse"
          >
            @if (d.totals.servers > 0) {
              <div class="flex h-full flex-col items-center justify-center gap-4 py-2">
                <mf-donut
                  [segments]="serverSegments()"
                  [centerValue]="int(d.totals.servers)"
                  centerLabel="servers"
                  ariaLabel="Server status distribution"
                />
              </div>
            } @else {
              <mf-empty-state
                [compact]="true"
                icon="server"
                title="No servers yet"
                description="Start a project’s server from the Server tab of the MCP Builder."
              />
            }
          </mf-card>
        </section>

        <section class="mt-4 grid gap-4 lg:grid-cols-3">
          <mf-card
            class="lg:col-span-2"
            title="Recently updated projects"
            icon="folder-kanban"
            [padded]="false"
          >
            <a cardActions routerLink="/projects" class="mf-link text-xs">All projects</a>
            @if (d.projects.length) {
              <ul class="divide-y divide-line">
                @for (p of d.projects; track p.id) {
                  @let s = serverView(p.serverStatus);
                  <li>
                    <a
                      [routerLink]="['/projects', p.id, 'builder', 'overview']"
                      class="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-elevated/50 sm:px-5"
                    >
                      <span
                        class="grid size-8 shrink-0 place-items-center rounded-md border border-line bg-elevated font-mono text-2xs text-fg-muted uppercase"
                      >
                        {{ p.language === 'python' ? 'py' : 'ts' }}
                      </span>
                      <div class="min-w-0 flex-1">
                        <p class="truncate text-[13px] font-medium text-fg">{{ p.name }}</p>
                        <p class="truncate text-xs text-fg-subtle">
                          {{ p.toolCount }} tools · {{ p.resourceCount }} resources · updated
                          {{ relative(p.updatedAt) }}
                        </p>
                      </div>
                      @if (p.pendingApprovalCount > 0) {
                        <mf-badge tone="warning" icon="shield-alert" class="hidden sm:inline-flex"
                          >{{ p.pendingApprovalCount }} pending</mf-badge
                        >
                      }
                      @if (p.latestVersion; as v) {
                        <mf-badge
                          [tone]="versionView(v.status).tone"
                          [mono]="true"
                          class="hidden md:inline-flex"
                          >v{{ v.semver }}</mf-badge
                        >
                      }
                      <span
                        class="flex w-24 shrink-0 items-center justify-end gap-1.5 text-xs text-fg-muted"
                      >
                        <mf-status-dot [tone]="s.tone" [pulse]="!!s.pulse" />
                        {{ s.label }}
                      </span>
                    </a>
                  </li>
                }
              </ul>
            } @else {
              <mf-empty-state [compact]="true" icon="folder-kanban" title="No projects yet">
                <a mfButton size="sm" variant="primary" icon="plus" routerLink="/projects/new"
                  >Create a project</a
                >
              </mf-empty-state>
            }
          </mf-card>

          <mf-card title="Recent activity" icon="history">
            @if (d.recentActivity.length) {
              <mf-activity-feed [events]="d.recentActivity" />
            } @else {
              <p class="py-6 text-center text-[13px] text-fg-subtle">
                Changes, approvals and deployments will show up here.
              </p>
            }
          </mf-card>
        </section>

        <mf-card class="mt-4" title="Recent deployments" icon="rocket" [padded]="false">
          <a cardActions routerLink="/deployments" class="mf-link text-xs">All deployments</a>
          @if (d.recentDeployments.length) {
            <ul class="divide-y divide-line">
              @for (dep of d.recentDeployments; track dep.id) {
                @let view = deploymentView(dep.status);
                <li>
                  <a
                    [routerLink]="['/deployments', dep.projectId, dep.id]"
                    class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 transition-colors hover:bg-elevated/50 sm:px-5"
                  >
                    <mf-badge [tone]="view.tone" [dot]="true" [pulse]="!!view.pulse">{{
                      view.label
                    }}</mf-badge>
                    <span class="min-w-0 flex-1 truncate text-[13px] font-medium text-fg">{{
                      dep.projectName ?? 'Project'
                    }}</span>
                    <span class="font-mono text-xs text-fg-muted">v{{ dep.version.semver }}</span>
                    <span class="text-xs text-fg-muted"
                      >{{ dep.target }} · {{ dep.environment }}</span
                    >
                    <span class="w-24 text-right text-xs text-fg-subtle">{{
                      relative(dep.createdAt)
                    }}</span>
                  </a>
                </li>
              }
            </ul>
          } @else {
            <p class="px-5 py-8 text-center text-[13px] text-fg-subtle">
              No deployments yet. Approve a generated version, then ship it from
              <a routerLink="/deployments" class="mf-link">Deployments</a>.
            </p>
          }
        </mf-card>
      }
    </div>
  `,
})
export class OverviewPage {
  private readonly api = inject(DashboardApi);
  private readonly org = inject(OrgContextService);
  private readonly session = inject(SessionService);

  protected readonly dashboard = rxResource({
    params: () => ({ organizationId: this.org.currentId() }),
    stream: ({ params }) => this.api.get(params.organizationId),
  });

  protected readonly data = computed<DashboardResponse | null>(() =>
    this.dashboard.hasValue() ? this.dashboard.value() : null,
  );

  protected readonly startOptions: StartOption[] = [
    {
      icon: 'list-checks',
      title: 'Guided wizard',
      text: 'Answer six questions; we scaffold integrations, auth and transports.',
      mode: 'wizard',
    },
    {
      icon: 'layers',
      title: 'From a template',
      text: 'GitHub triage, Postgres analytics, internal APIs and more.',
      mode: 'template',
    },
    {
      icon: 'sparkles',
      title: 'Describe it to AI',
      text: 'Explain what the server should do and review the draft.',
      mode: 'ai',
    },
    {
      icon: 'upload',
      title: 'Import a manifest',
      text: 'Bring an existing mcpforge.yaml or JSON manifest.',
      mode: 'import',
    },
  ];

  protected readonly greeting = computed(() => {
    const first = (this.session.user()?.displayName ?? '').split(/\s+/)[0];
    const hour = new Date().getHours();
    const part =
      hour < 5
        ? 'Good evening'
        : hour < 12
          ? 'Good morning'
          : hour < 18
            ? 'Good afternoon'
            : 'Good evening';
    return first ? `${part}, ${first}` : 'Overview';
  });

  protected readonly subtitle = computed(() => {
    const org = this.org.current()?.organizationName;
    return org ? `What’s happening across ${org}.` : 'What’s happening across your organizations.';
  });

  protected readonly series = computed<ChartSeries[]>(() => {
    const points = this.data()?.executionSeries ?? [];
    return [
      {
        name: 'Executions',
        tone: 'accent',
        points: points.map((p) => ({ t: p.bucket, v: p.executions })),
      },
      {
        name: 'Errors',
        tone: 'danger',
        points: points.map((p) => ({ t: p.bucket, v: p.errors })),
        line: true,
      },
    ];
  });

  protected readonly hasExecutions = computed(() =>
    (this.data()?.executionSeries ?? []).some((p) => p.executions > 0),
  );
  protected readonly executionTrend = computed(() =>
    (this.data()?.executionSeries ?? []).map((p) => p.executions),
  );
  protected readonly errorTrend = computed(() =>
    (this.data()?.executionSeries ?? []).map((p) => p.errors),
  );

  protected readonly serverSegments = computed<DonutSegment[]>(() => {
    const t = this.data()?.totals;
    if (!t) return [];
    const healthyRunning = Math.max(0, t.runningServers - t.unhealthyServers);
    const other = Math.max(0, t.servers - t.runningServers - t.stoppedServers - t.unhealthyServers);
    return [
      { label: 'Running', value: healthyRunning, tone: 'success' },
      { label: 'Unhealthy', value: t.unhealthyServers, tone: 'warning' },
      { label: 'Stopped', value: t.stoppedServers, tone: 'neutral' },
      { label: 'Other', value: other, tone: 'info' },
    ].filter((s) => s.value > 0) as DonutSegment[];
  });

  protected int = formatInteger;
  protected compact = formatCompact;
  protected percent = formatPercent;
  protected duration = formatDuration;
  protected relative = (iso: string) => formatRelative(iso);
  protected serverView = serverStatusView;
  protected versionView = versionStatusView;
  protected deploymentView = deploymentStatusView;
}
