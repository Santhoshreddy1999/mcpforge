import { Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { EMPTY, catchError, switchMap, takeWhile, timer } from 'rxjs';
import { DeploymentsApi } from '../../core/api/deployments.api';
import type { DeploymentDetail } from '../../core/models/api';
import { ToastService } from '../../core/notify/toast.service';
import { saveResponse } from '../../core/util/download';
import {
  formatBytes,
  formatDateTime,
  formatRelative,
  formatTime,
  slugify,
} from '../../core/util/format';
import { deploymentStatusView, isDeploymentTransitional } from '../../core/util/status';
import { flattenTree } from '../builder/code/file-tree';
import { ClientConfigsComponent, type ConfigMode } from '../builder/server/client-configs';
import { BadgeComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CalloutComponent, CardComponent } from '../../shared/ui/card';
import { CodeBlockComponent } from '../../shared/ui/code/code-block';
import { ConfirmService } from '../../shared/ui/dialog/confirm';
import { IconComponent } from '../../shared/ui/icon/icon';
import { KeyValueComponent, KeyValueListComponent } from '../../shared/ui/key-value';
import { SkeletonComponent } from '../../shared/ui/misc';
import { PageHeaderComponent, type Crumb } from '../../shared/ui/page-header';
import { ErrorStateComponent } from '../../shared/ui/states';
import {
  DEPLOYMENT_TARGETS,
  canStop,
  deploymentTimeline,
  fallbackSteps,
  nextSteps,
  parseDeploymentLog,
  type StepState,
} from './deployment-model';

const POLL_MS = 3000;

const STEP_STYLE: Record<
  StepState,
  { icon: 'circle-check' | 'loader' | 'circle-x' | 'circle'; cls: string }
> = {
  done: { icon: 'circle-check', cls: 'text-success' },
  current: { icon: 'loader', cls: 'text-info animate-spin' },
  failed: { icon: 'circle-x', cls: 'text-danger' },
  pending: { icon: 'circle', cls: 'text-fg-subtle' },
};

/** `/deployments/:projectId/:deploymentId` */
@Component({
  selector: 'mf-deployment-detail-page',
  imports: [
    RouterLink,
    ClientConfigsComponent,
    BadgeComponent,
    ButtonComponent,
    CalloutComponent,
    CardComponent,
    CodeBlockComponent,
    IconComponent,
    KeyValueComponent,
    KeyValueListComponent,
    SkeletonComponent,
    PageHeaderComponent,
    ErrorStateComponent,
  ],
  template: `
    <div class="mf-page">
      @if (detail.error() && !detail.hasValue()) {
        <mf-page-header
          title="Deployment"
          [breadcrumbs]="[{ label: 'Deployments', link: '/deployments' }]"
        />
        <mf-card class="mt-6"
          ><mf-error-state
            [error]="detail.error()"
            title="This deployment couldn’t be loaded"
            (retry)="detail.reload()"
        /></mf-card>
      } @else if (!detail.hasValue()) {
        <mf-skeleton class="h-10 w-80" />
        <div class="mt-6 grid gap-4 lg:grid-cols-3">
          <mf-skeleton class="h-72 lg:col-span-2" />
          <mf-skeleton class="h-72" />
        </div>
      } @else {
        @let d = detail.value();
        @let info = targets[d.target];
        @let st = statusView(d.status);
        <mf-page-header
          [title]="(d.projectName || 'Deployment') + ' v' + d.version.semver"
          [icon]="info.icon"
          [breadcrumbs]="crumbs()"
          [description]="info.label + ' · ' + d.environment + ' environment'"
        >
          <div headerMeta class="mt-2 flex flex-wrap items-center gap-2">
            <mf-badge
              [tone]="st.tone"
              [dot]="true"
              [pulse]="!!st.pulse"
              data-testid="deployment-status"
              >{{ st.label }}</mf-badge
            >
            <span class="text-xs text-fg-subtle">Created {{ relative(d.createdAt) }}</span>
          </div>
          <ng-container headerActions>
            @if (d.target === 'docker' && d.status === 'RUNNING' && d.serverId) {
              <a
                mfButton
                size="sm"
                icon="flask-conical"
                routerLink="/playground"
                [queryParams]="{ project: d.projectId, server: d.serverId }"
                >Open in Playground</a
              >
            }
            @if (d.artifacts.length || d.status === 'ARTIFACTS_READY') {
              <button
                mfButton
                size="sm"
                icon="download"
                type="button"
                [loading]="downloading()"
                (click)="download(d)"
                data-testid="download-artifacts"
              >
                Download bundle
              </button>
            }
            @if (canStop(d)) {
              <button
                mfButton
                size="sm"
                variant="danger"
                icon="circle-stop"
                type="button"
                [loading]="stopping()"
                (click)="stop(d)"
                data-testid="stop-deployment"
              >
                Stop
              </button>
            }
          </ng-container>
        </mf-page-header>

        <div class="mt-6 grid gap-4 lg:grid-cols-3">
          <div class="min-w-0 space-y-4 lg:col-span-2">
            @if (d.status === 'FAILED' && d.error) {
              <mf-callout tone="danger" title="Deployment failed">{{ d.error }}</mf-callout>
            }

            <mf-card title="Progress" icon="list-checks">
              <ol class="relative space-y-4" data-testid="deployment-timeline">
                @for (step of timeline(); track $index; let last = $last) {
                  <li class="relative flex gap-3">
                    @if (!last) {
                      <span
                        class="absolute top-6 bottom-[-14px] left-[9px] w-px bg-line"
                        aria-hidden="true"
                      ></span>
                    }
                    <mf-icon
                      [name]="stepStyle[step.state].icon"
                      class="relative size-[19px] shrink-0 bg-surface"
                      [class]="stepStyle[step.state].cls"
                    />
                    <div class="min-w-0">
                      <p
                        class="text-[13px] font-medium"
                        [class]="step.state === 'pending' ? 'text-fg-subtle' : 'text-fg'"
                      >
                        {{ step.label }}
                      </p>
                      @if (step.at || step.detail) {
                        <p class="text-xs text-fg-muted">
                          {{ step.at ? dateTime(step.at) : ''
                          }}{{ step.at && step.detail ? ' · ' : '' }}{{ step.detail }}
                        </p>
                      }
                    </div>
                  </li>
                }
              </ol>
            </mf-card>

            @if (info.managed) {
              @if (d.status === 'RUNNING' && d.endpointUrl) {
                <mf-card
                  title="Connect a client"
                  icon="plug"
                  description="Paste one of these into your MCP client. Credentials stay placeholders — fill them in locally."
                >
                  <mf-client-configs
                    [projectId]="d.projectId"
                    [serverId]="d.serverId"
                    [(mode)]="configMode"
                  />
                </mf-card>
              }
            } @else {
              <mf-card
                title="Run the bundle"
                icon="terminal"
                [description]="
                  steps().fromLog
                    ? 'Generated for this bundle. Run the commands from the unpacked folder.'
                    : 'The exact commands appear here once the bundle is ready.'
                "
              >
                @if (steps().items.length) {
                  <ol class="space-y-3" data-testid="deployment-instructions">
                    @for (step of steps().items; track $index) {
                      <li class="flex gap-3">
                        <span
                          class="mt-1.5 grid size-5 shrink-0 place-items-center rounded-full bg-elevated text-2xs font-semibold text-fg-muted tabular-nums"
                          >{{ $index + 1 }}</span
                        >
                        <mf-code-block
                          class="min-w-0 flex-1"
                          [code]="step"
                          language="bash"
                          [wrap]="true"
                          [maxHeight]="null"
                        />
                      </li>
                    }
                  </ol>
                } @else {
                  <p class="text-[13px] text-fg-muted">Waiting for the bundle…</p>
                }
                <p class="mt-4 text-xs text-fg-subtle">
                  Bundles contain secret templates without values. MCPForge never stores cluster or
                  host credentials.
                </p>
              </mf-card>
            }

            <mf-card title="Log" icon="scroll-text" [padded]="false">
              <span cardActions class="text-2xs text-fg-subtle">{{
                transitional() ? 'Live' : logLines().length + ' lines'
              }}</span>
              @if (logLines().length) {
                <ol
                  class="max-h-[420px] overflow-auto bg-code px-4 py-3 font-mono text-xs leading-relaxed"
                  data-testid="deployment-log"
                >
                  @for (line of logLines(); track $index) {
                    <li class="flex gap-3 whitespace-pre-wrap">
                      @if (line.ts) {
                        <span class="shrink-0 text-fg-subtle select-none">{{ time(line.ts) }}</span>
                      }
                      <span [class]="logTone[line.tone]">{{ line.message }}</span>
                    </li>
                  }
                </ol>
              } @else {
                <p class="px-5 py-6 text-[13px] text-fg-subtle">No log output yet.</p>
              }
            </mf-card>
          </div>

          <div class="min-w-0 space-y-4">
            <mf-card title="Details" icon="info">
              <mf-kv-list>
                <mf-kv label="Target">{{ info.label }}</mf-kv>
                <mf-kv label="Environment" [mono]="true">{{ d.environment }}</mf-kv>
                <mf-kv label="Version">
                  <a
                    class="mf-link font-mono"
                    [routerLink]="['/projects', d.projectId, 'builder', 'versions']"
                    [queryParams]="{ version: d.version.id }"
                    >v{{ d.version.semver }} · #{{ d.version.versionNumber }}</a
                  >
                </mf-kv>
                @if (d.endpointUrl) {
                  <mf-kv label="Endpoint" [mono]="true" [copy]="d.endpointUrl">{{
                    d.endpointUrl
                  }}</mf-kv>
                }
                @if (d.imageRef) {
                  <mf-kv label="Image" [mono]="true" [copy]="d.imageRef">{{ d.imageRef }}</mf-kv>
                }
                @if (d.config.replicas) {
                  <mf-kv label="Replicas">{{ d.config.replicas }}</mf-kv>
                }
                @if (d.config.namespace) {
                  <mf-kv label="Namespace" [mono]="true">{{ d.config.namespace }}</mf-kv>
                }
                @if (d.config.imageRepository) {
                  <mf-kv label="Image repository" [mono]="true">{{
                    d.config.imageRepository
                  }}</mf-kv>
                }
                <mf-kv label="Requested by">{{ d.requestedBy?.displayName ?? '—' }}</mf-kv>
                <mf-kv label="Started">{{ d.startedAt ? dateTime(d.startedAt) : '—' }}</mf-kv>
                <mf-kv label="Finished">{{ d.finishedAt ? dateTime(d.finishedAt) : '—' }}</mf-kv>
                <mf-kv label="Deployment ID" [mono]="true" [copy]="d.id">{{
                  d.id.slice(0, 8)
                }}</mf-kv>
              </mf-kv-list>
            </mf-card>

            @if (d.artifacts.length) {
              <mf-card
                title="Artifacts"
                icon="package"
                [description]="d.artifacts.length + ' files · ' + bytes(artifactSize())"
              >
                <ul
                  class="max-h-80 overflow-auto font-mono text-xs"
                  data-testid="deployment-artifacts"
                >
                  @for (node of tree(); track node.path) {
                    <li
                      class="flex items-center gap-1.5 py-0.5"
                      [style.padding-left.px]="node.depth * 14"
                    >
                      <mf-icon
                        [name]="node.kind === 'dir' ? 'folder' : 'file'"
                        class="size-3.5 shrink-0 text-fg-subtle"
                      />
                      <span
                        class="min-w-0 flex-1 truncate"
                        [class]="node.kind === 'dir' ? 'text-fg-muted' : 'text-fg'"
                        >{{ node.name }}</span
                      >
                      @if (node.kind === 'file') {
                        <span class="shrink-0 text-2xs text-fg-subtle">{{ bytes(node.size) }}</span>
                      }
                    </li>
                  }
                </ul>
              </mf-card>
            }
          </div>
        </div>
      }
    </div>
  `,
})
export class DeploymentDetailPage {
  private readonly api = inject(DeploymentsApi);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly projectId = input.required<string>();
  readonly deploymentId = input.required<string>();

  protected readonly detail = rxResource({
    params: () => ({ projectId: this.projectId(), deploymentId: this.deploymentId() }),
    stream: ({ params }) => {
      let first = true;
      return timer(0, POLL_MS).pipe(
        switchMap(() => {
          if (first) {
            first = false;
            return this.api.get(params.projectId, params.deploymentId);
          }
          return this.api
            .get(params.projectId, params.deploymentId, true)
            .pipe(catchError(() => EMPTY));
        }),
        takeWhile((d) => isDeploymentTransitional(d.status), true),
      );
    },
  });

  protected readonly targets = DEPLOYMENT_TARGETS;
  protected readonly statusView = deploymentStatusView;
  protected readonly stepStyle = STEP_STYLE;
  protected readonly canStop = canStop;
  protected readonly logTone = {
    default: 'text-fg-muted',
    danger: 'text-danger',
    success: 'text-success',
    step: 'text-accent-text',
  } as const;
  protected readonly configMode = signal<ConfigMode>('remote');
  protected readonly stopping = signal(false);
  protected readonly downloading = signal(false);

  private readonly current = computed<DeploymentDetail | null>(() =>
    this.detail.hasValue() ? this.detail.value() : null,
  );
  protected readonly transitional = computed(() => {
    const d = this.current();
    return !!d && isDeploymentTransitional(d.status);
  });
  protected readonly crumbs = computed<Crumb[]>(() => {
    const d = this.current();
    return [
      { label: 'Deployments', link: '/deployments' },
      {
        label: d?.projectName ?? 'Project',
        link: ['/projects', this.projectId(), 'builder', 'overview'],
      },
      { label: `#${this.deploymentId().slice(0, 8)}` },
    ];
  });
  protected readonly timeline = computed(() => {
    const d = this.current();
    return d ? deploymentTimeline(d) : [];
  });
  protected readonly logLines = computed(() => parseDeploymentLog(this.current()?.log));
  protected readonly steps = computed(() => {
    const d = this.current();
    const fromLog = nextSteps(this.logLines());
    if (fromLog.length) return { items: fromLog, fromLog: true };
    const slug = slugify(d?.projectName ?? 'mcp-server');
    return {
      items: d && d.status === 'ARTIFACTS_READY' ? fallbackSteps(d.target, slug) : [],
      fromLog: false,
    };
  });
  protected readonly tree = computed(() => flattenTree(this.current()?.artifacts ?? []));
  protected readonly artifactSize = computed(() =>
    (this.current()?.artifacts ?? []).reduce((sum, f) => sum + f.size, 0),
  );

  protected readonly relative = (iso: string) => formatRelative(iso);
  protected readonly dateTime = (iso: string) => formatDateTime(iso);
  protected readonly time = (iso: string) => formatTime(iso);
  protected readonly bytes = formatBytes;

  protected async stop(d: DeploymentDetail): Promise<void> {
    const managed = DEPLOYMENT_TARGETS[d.target].managed;
    const ok = await this.confirm.confirm({
      title: `Stop v${d.version.semver} in ${d.environment}?`,
      message: managed
        ? 'The container is stopped and its endpoint stops answering. Connected MCP clients lose their session.'
        : 'Marks this deployment as stopped. Bundles you already applied keep running where you applied them.',
      confirmLabel: 'Stop deployment',
      tone: 'danger',
    });
    if (!ok) return;
    this.stopping.set(true);
    this.api.stop(d.projectId, d.id).subscribe({
      next: (updated) => {
        this.stopping.set(false);
        this.toast.success(
          'Deployment stopping',
          `v${updated.version.semver} · ${updated.environment}`,
        );
        this.detail.reload();
      },
      error: () => this.stopping.set(false),
    });
  }

  protected download(d: DeploymentDetail): void {
    this.downloading.set(true);
    this.api.artifacts(d.projectId, d.id).subscribe({
      next: (response) => {
        this.downloading.set(false);
        saveResponse(
          response,
          `${slugify(d.projectName ?? 'mcp-server')}-${d.target}-${d.version.semver}.zip`,
        );
      },
      error: () => this.downloading.set(false),
    });
  }
}
