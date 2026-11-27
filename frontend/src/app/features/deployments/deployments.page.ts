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
import { firstValueFrom } from 'rxjs';
import { DeploymentsApi } from '../../core/api/deployments.api';
import { OrgContextService } from '../../core/context/org-context.service';
import { ProjectContextService } from '../../core/context/project-context.service';
import type { Deployment, DeploymentStatus } from '../../core/models/api';
import { formatRelative } from '../../core/util/format';
import { deploymentStatusView, isDeploymentTransitional } from '../../core/util/status';
import { BadgeComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CardComponent } from '../../shared/ui/card';
import { CellDefDirective, DataTableComponent, type Column } from '../../shared/ui/data-table';
import { DialogService } from '../../shared/ui/dialog/dialog.service';
import { SelectComponent, type SelectOption } from '../../shared/ui/form/select';
import { IconComponent } from '../../shared/ui/icon/icon';
import { PageHeaderComponent } from '../../shared/ui/page-header';
import { PaginationComponent } from '../../shared/ui/pagination';
import { EmptyStateComponent, ErrorStateComponent } from '../../shared/ui/states';
import { CreateDeploymentComponent, type CreateDeploymentData } from './create-deployment';
import { DEPLOYMENT_TARGETS } from './deployment-model';

const PAGE_SIZE = 20;
const POLL_MS = 5000;
const STATUSES: DeploymentStatus[] = [
  'RUNNING',
  'ARTIFACTS_READY',
  'PENDING',
  'BUILDING',
  'DEPLOYING',
  'FAILED',
  'STOPPED',
  'SUPERSEDED',
];

/** `/deployments?status=&new=1` — deployments across the organization. */
@Component({
  selector: 'mf-deployments-page',
  imports: [
    RouterLink,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    CellDefDirective,
    DataTableComponent,
    SelectComponent,
    IconComponent,
    PageHeaderComponent,
    PaginationComponent,
    EmptyStateComponent,
    ErrorStateComponent,
  ],
  template: `
    <div class="mf-page">
      <mf-page-header
        title="Deployments"
        icon="rocket"
        description="Approved versions running on managed Docker, or packaged for Docker Compose, Kubernetes and local machines."
      >
        <button
          headerActions
          mfButton
          variant="primary"
          icon="rocket"
          type="button"
          (click)="create()"
          data-testid="new-deployment"
        >
          New deployment
        </button>
      </mf-page-header>

      <div class="mt-6 flex flex-wrap items-center gap-2">
        <mf-select
          class="w-48"
          ariaLabel="Status"
          size="sm"
          [options]="statusOptions"
          [(value)]="status"
          data-testid="deployment-status-filter"
        />
        @if (status()) {
          <button
            mfButton
            variant="ghost"
            size="sm"
            icon="x"
            type="button"
            (click)="status.set('')"
          >
            Clear filter
          </button>
        }
        <span class="ml-auto text-xs text-fg-subtle">
          @if (polling()) {
            <span class="inline-flex items-center gap-1.5"
              ><span class="size-1.5 animate-pulse rounded-full bg-info"></span>Updating while
              deployments are in progress</span
            >
          }
        </span>
      </div>

      <div class="mt-4">
        @if (deployments.error()) {
          <mf-card
            ><mf-error-state
              [error]="deployments.error()"
              title="Deployments couldn’t be loaded"
              (retry)="deployments.reload()"
          /></mf-card>
        } @else if (!page()) {
          <mf-card [padded]="false"
            ><mf-data-table [columns]="columns" [rows]="[]" [loading]="true"
          /></mf-card>
        } @else if (page(); as p) {
          @if (!p.items.length) {
            <mf-card>
              @if (status()) {
                <mf-empty-state
                  icon="list-filter"
                  title="No deployments with this status"
                  description="Choose another status or clear the filter."
                >
                  <button mfButton type="button" icon="x" (click)="status.set('')">
                    Clear filter
                  </button>
                </mf-empty-state>
              } @else {
                <mf-empty-state
                  icon="rocket"
                  title="Nothing deployed yet"
                  description="Generate a version, have an admin approve it, then deploy it to managed Docker or download a bundle for Compose, Kubernetes or your machine."
                >
                  <button mfButton variant="primary" icon="rocket" type="button" (click)="create()">
                    New deployment
                  </button>
                  <a mfButton icon="git-branch" routerLink="/builder">Open the builder</a>
                </mf-empty-state>
              }
            </mf-card>
          } @else {
            <mf-card [padded]="false">
              <mf-data-table
                [columns]="columns"
                [rows]="p.items"
                [trackBy]="trackById"
                [rowClickable]="true"
                (rowClick)="open($event)"
                caption="Deployments"
                data-testid="deployment-list"
              >
                <ng-template mfCell="project" [mfCellOf]="p.items" let-row>
                  <div class="min-w-0">
                    <p class="truncate font-medium text-fg">{{ row.projectName || 'Project' }}</p>
                    <p class="truncate font-mono text-2xs text-fg-subtle">
                      v{{ row.version.semver }} · #{{ row.version.versionNumber }}
                    </p>
                  </div>
                </ng-template>
                <ng-template mfCell="target" [mfCellOf]="p.items" let-row>
                  <span class="inline-flex items-center gap-1.5 text-fg-muted"
                    ><mf-icon [name]="targets[row.target].icon" class="size-3.5" />{{
                      targets[row.target].label
                    }}</span
                  >
                </ng-template>
                <ng-template mfCell="environment" [mfCellOf]="p.items" let-row>
                  <mf-badge [mono]="true">{{ row.environment }}</mf-badge>
                </ng-template>
                <ng-template mfCell="status" [mfCellOf]="p.items" let-row>
                  <mf-badge
                    [tone]="statusView(row.status).tone"
                    [dot]="true"
                    [pulse]="!!statusView(row.status).pulse"
                    >{{ statusView(row.status).label }}</mf-badge
                  >
                </ng-template>
                <ng-template mfCell="where" [mfCellOf]="p.items" let-row>
                  <span class="block max-w-64 truncate font-mono text-xs text-fg-muted">{{
                    row.endpointUrl ||
                      row.imageRef ||
                      (targets[row.target].managed ? '—' : 'Bundle')
                  }}</span>
                </ng-template>
              </mf-data-table>
            </mf-card>
            <mf-pagination
              class="mt-4"
              [(page)]="pageIndex"
              [size]="p.size"
              [totalItems]="p.totalItems"
              [totalPages]="p.totalPages"
            />
          }
        }
      </div>
    </div>
  `,
})
export class DeploymentsPage {
  private readonly api = inject(DeploymentsApi);
  private readonly org = inject(OrgContextService);
  private readonly context = inject(ProjectContextService);
  private readonly dialogs = inject(DialogService);
  private readonly router = inject(Router);

  /** `?new=1` opens the create dialog, e.g. from a version's "Deploy" action. */
  readonly new = input<string | undefined>();
  readonly version = input<string | undefined>();
  readonly statusParam = input<string | undefined>(undefined, { alias: 'status' });

  protected readonly targets = DEPLOYMENT_TARGETS;
  protected readonly statusView = deploymentStatusView;
  protected readonly statusOptions: SelectOption<DeploymentStatus | ''>[] = [
    { value: '', label: 'Any status' },
    ...STATUSES.map((s) => ({ value: s, label: deploymentStatusView(s).label })),
  ];
  protected readonly status = linkedSignal<DeploymentStatus | ''>(() => {
    const value = this.statusParam() as DeploymentStatus | undefined;
    return value && STATUSES.includes(value) ? value : '';
  });
  protected readonly pageIndex = linkedSignal<string, number>({
    source: () => `${this.status()}|${this.org.currentId()}`,
    computation: () => 0,
  });

  protected readonly columns: Column<Deployment>[] = [
    { key: 'project', label: 'Project & version', mobile: 'title' },
    { key: 'target', label: 'Target', width: '170px' },
    { key: 'environment', label: 'Environment', width: '130px' },
    { key: 'status', label: 'Status', width: '150px' },
    { key: 'where', label: 'Endpoint / image', showFrom: 'xl' },
    {
      key: 'createdAt',
      label: 'Created',
      width: '130px',
      value: (row) => formatRelative(row.createdAt),
    },
  ];

  protected readonly deployments = rxResource({
    params: () => ({
      organizationId: this.org.currentId() ?? undefined,
      status: this.status() || undefined,
      page: this.pageIndex(),
      size: PAGE_SIZE,
    }),
    stream: ({ params }) => this.api.list(params),
  });
  protected readonly page = computed(() =>
    this.deployments.hasValue() ? this.deployments.value() : null,
  );
  protected readonly polling = computed(
    () => !!this.page()?.items.some((d) => isDeploymentTransitional(d.status)),
  );
  private openedFromQuery = false;
  protected readonly trackById = (row: Deployment) => row.id;

  constructor() {
    effect((onCleanup) => {
      if (!this.polling()) return;
      const handle = setTimeout(() => this.deployments.reload(), POLL_MS);
      onCleanup(() => clearTimeout(handle));
    });

    effect(() => {
      const status = this.status();
      untracked(
        () =>
          void this.router.navigate([], {
            queryParams: { status: status || null },
            queryParamsHandling: 'merge',
            replaceUrl: true,
          }),
      );
    });

    effect(() => {
      if (this.openedFromQuery || !this.new()) return;
      this.openedFromQuery = true;
      untracked(() => {
        void this.router.navigate([], {
          queryParams: { new: null, version: null },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        });
        void this.create(this.version());
      });
    });
  }

  protected open(d: Deployment): void {
    void this.router.navigate(['/deployments', d.projectId, d.id]);
  }

  protected async create(versionId?: string): Promise<void> {
    const ref = this.dialogs.open<Deployment, CreateDeploymentData, CreateDeploymentComponent>(
      CreateDeploymentComponent,
      {
        width: '680px',
        data: { projectId: this.context.projectId(), versionId },
      },
    );
    const created = await firstValueFrom(ref.closed);
    if (created) void this.router.navigate(['/deployments', created.projectId, created.id]);
  }
}
