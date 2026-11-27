import {
  Component,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { rxResource, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { debounceTime, distinctUntilChanged } from 'rxjs';
import { ProjectsApi } from '../../core/api/projects.api';
import { OrgContextService } from '../../core/context/org-context.service';
import { ProjectContextService } from '../../core/context/project-context.service';
import type { ProjectStatus, ProjectSummary } from '../../core/models/api';
import type { Language } from '../../core/models/manifest';
import { readStored, writeStored } from '../../core/util/storage';
import { formatRelative } from '../../core/util/format';
import { projectStatusView, serverStatusView, versionStatusView } from '../../core/util/status';
import { BadgeComponent, StatusDotComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CardComponent } from '../../shared/ui/card';
import {
  CellDefDirective,
  DataTableComponent,
  type Column,
  type SortState,
} from '../../shared/ui/data-table';
import { InputComponent } from '../../shared/ui/form/input';
import { SelectComponent, type SelectOption } from '../../shared/ui/form/select';
import { IconComponent } from '../../shared/ui/icon/icon';
import { MenuButtonComponent, type MenuAction } from '../../shared/ui/menu';
import { SkeletonComponent } from '../../shared/ui/misc';
import { PageHeaderComponent } from '../../shared/ui/page-header';
import { PaginationComponent } from '../../shared/ui/pagination';
import { EmptyStateComponent, ErrorStateComponent } from '../../shared/ui/states';
import { SegmentedComponent, type SegmentOption } from '../../shared/ui/tabs';
import { ProjectActions } from './project-actions';

type ViewMode = 'grid' | 'list';
const VIEW_KEY = 'mcpforge.projects.view';
const PAGE_SIZE = 12;

const SORTS: SelectOption<string>[] = [
  { value: 'updatedAt,desc', label: 'Recently updated' },
  { value: 'createdAt,desc', label: 'Newest first' },
  { value: 'createdAt,asc', label: 'Oldest first' },
  { value: 'name,asc', label: 'Name A–Z' },
  { value: 'name,desc', label: 'Name Z–A' },
];

@Component({
  selector: 'mf-projects-page',
  imports: [
    RouterLink,
    PageHeaderComponent,
    ButtonComponent,
    InputComponent,
    SelectComponent,
    SegmentedComponent,
    BadgeComponent,
    StatusDotComponent,
    IconComponent,
    MenuButtonComponent,
    SkeletonComponent,
    CardComponent,
    DataTableComponent,
    CellDefDirective,
    PaginationComponent,
    EmptyStateComponent,
    ErrorStateComponent,
  ],
  template: `
    <div class="mf-page">
      <mf-page-header
        title="Projects"
        description="Each project is one MCP server: its tools, resources, prompts, integrations and settings."
      >
        <ng-container headerActions>
          <a mfButton routerLink="/projects/new" [queryParams]="{ mode: 'template' }" icon="layers"
            >Templates</a
          >
          <a
            mfButton
            routerLink="/projects/new"
            variant="primary"
            icon="plus"
            data-testid="create-project"
            >New project</a
          >
        </ng-container>
      </mf-page-header>

      <div class="mt-6 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <mf-input
          class="sm:w-72"
          icon="search"
          placeholder="Search by name or description"
          ariaLabel="Search projects"
          type="search"
          [clearable]="true"
          [(value)]="search"
        />
        <div class="flex flex-wrap items-center gap-2">
          <mf-select
            class="w-36"
            ariaLabel="Status"
            size="sm"
            [options]="statusOptions"
            [(value)]="status"
          />
          <mf-select
            class="w-36"
            ariaLabel="Language"
            size="sm"
            [options]="languageOptions"
            [(value)]="language"
          />
          <mf-select class="w-44" ariaLabel="Sort" size="sm" [options]="sorts" [(value)]="sort" />
        </div>
        <div class="flex items-center gap-2 sm:ml-auto">
          @if (hasFilters()) {
            <button
              mfButton
              variant="ghost"
              size="sm"
              icon="x"
              type="button"
              (click)="clearFilters()"
            >
              Clear filters
            </button>
          }
          <mf-segmented label="Layout" [iconOnly]="true" [options]="viewOptions" [(value)]="view" />
        </div>
      </div>

      <div class="mt-5">
        @if (projects.error()) {
          <mf-card
            ><mf-error-state
              [error]="projects.error()"
              title="Projects couldn’t be loaded"
              (retry)="projects.reload()"
          /></mf-card>
        } @else if (projects.isLoading() && !page()) {
          @if (view() === 'grid') {
            <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true">
              @for (i of [1, 2, 3, 4, 5, 6]; track i) {
                <mf-skeleton class="h-44" />
              }
            </div>
          } @else {
            <mf-card [padded]="false"
              ><mf-data-table [columns]="columns" [rows]="[]" [loading]="true"
            /></mf-card>
          }
        } @else if (page(); as p) {
          @if (p.totalItems === 0) {
            <mf-card>
              @if (hasFilters()) {
                <mf-empty-state
                  icon="search"
                  title="No projects match these filters"
                  description="Try another search term or clear the filters."
                >
                  <button mfButton type="button" icon="x" (click)="clearFilters()">
                    Clear filters
                  </button>
                </mf-empty-state>
              } @else {
                <mf-empty-state
                  icon="folder-kanban"
                  title="No projects yet"
                  description="Create your first MCP server with the guided wizard, start from a template, or describe it and let AI draft the manifest."
                >
                  <a
                    mfButton
                    variant="primary"
                    icon="plus"
                    routerLink="/projects/new"
                    data-testid="empty-create-project"
                    >Create project</a
                  >
                  <a
                    mfButton
                    icon="sparkles"
                    routerLink="/projects/new"
                    [queryParams]="{ mode: 'ai' }"
                    >Build with AI</a
                  >
                </mf-empty-state>
              }
            </mf-card>
          } @else {
            <div [class.opacity-60]="projects.isLoading()" class="transition-opacity">
              @if (view() === 'grid') {
                <ul class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="project-grid">
                  @for (project of p.items; track project.id) {
                    @let server = serverView(project.serverStatus);
                    @let st = statusView(project.status);
                    <li
                      class="mf-card group relative flex flex-col p-4 transition-[border-color,box-shadow] duration-150 hover:border-line-strong hover:shadow-pop"
                    >
                      <div class="flex items-start gap-3">
                        <span
                          class="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-elevated font-mono text-2xs font-medium text-fg-muted uppercase"
                        >
                          {{ project.language === 'python' ? 'py' : 'ts' }}
                        </span>
                        <div class="min-w-0 flex-1">
                          <a
                            [routerLink]="['/projects', project.id, 'builder', 'overview']"
                            class="block truncate text-sm font-semibold text-fg after:absolute after:inset-0 after:content-['']"
                          >
                            {{ project.name }}
                          </a>
                          <p class="truncate font-mono text-2xs text-fg-subtle">
                            {{ project.slug }}
                          </p>
                        </div>
                        <div class="relative z-10 -mt-1 -mr-1">
                          <mf-menu-button
                            [items]="actionMap().get(project.id) ?? []"
                            [label]="'Actions for ' + project.name"
                          />
                        </div>
                      </div>
                      <p class="mt-3 line-clamp-2 min-h-10 text-[13px] leading-5 text-fg-muted">
                        {{ project.description || 'No description yet.' }}
                      </p>
                      <div class="mt-3 flex flex-wrap items-center gap-1.5">
                        @if (project.status !== 'ACTIVE') {
                          <mf-badge [tone]="st.tone">{{ st.label }}</mf-badge>
                        }
                        @if (project.domain) {
                          <mf-badge tone="neutral">{{ project.domain }}</mf-badge>
                        }
                        @if (project.pendingApprovalCount > 0) {
                          <mf-badge tone="warning" icon="shield-alert"
                            >{{ project.pendingApprovalCount }} pending</mf-badge
                          >
                        }
                        @if (project.latestVersion; as v) {
                          <mf-badge [tone]="versionView(v.status).tone" [mono]="true"
                            >v{{ v.semver }}</mf-badge
                          >
                        }
                      </div>
                      <div class="flex-1"></div>
                      <div
                        class="mt-4 flex items-center gap-3 border-t border-line pt-3 text-xs text-fg-muted"
                      >
                        <span class="inline-flex items-center gap-1"
                          ><mf-icon name="wrench" class="size-3.5 text-fg-subtle" />{{
                            project.toolCount
                          }}</span
                        >
                        <span class="inline-flex items-center gap-1"
                          ><mf-icon name="file-text" class="size-3.5 text-fg-subtle" />{{
                            project.resourceCount
                          }}</span
                        >
                        <span class="inline-flex items-center gap-1"
                          ><mf-icon name="plug" class="size-3.5 text-fg-subtle" />{{
                            project.integrationCount
                          }}</span
                        >
                        <span class="ml-auto inline-flex items-center gap-1.5">
                          <mf-status-dot [tone]="server.tone" [pulse]="!!server.pulse" />{{
                            server.label
                          }}
                        </span>
                      </div>
                    </li>
                  }
                </ul>
              } @else {
                <mf-card [padded]="false">
                  <mf-data-table
                    [columns]="columns"
                    [rows]="p.items"
                    [trackBy]="trackById"
                    [sort]="tableSort()"
                    (sortChange)="onTableSort($event)"
                    [rowClickable]="true"
                    (rowClick)="open($event)"
                    caption="Projects"
                  >
                    <ng-template mfCell="name" [mfCellOf]="p.items" let-row>
                      <div class="min-w-0">
                        <p class="truncate font-medium text-fg">{{ row.name }}</p>
                        <p class="truncate text-xs text-fg-subtle">
                          {{ row.description || row.slug }}
                        </p>
                      </div>
                    </ng-template>
                    <ng-template mfCell="status" [mfCellOf]="p.items" let-row>
                      <mf-badge [tone]="statusView(row.status).tone">{{
                        statusView(row.status).label
                      }}</mf-badge>
                    </ng-template>
                    <ng-template mfCell="server" [mfCellOf]="p.items" let-row>
                      <span class="inline-flex items-center gap-1.5 text-fg-muted">
                        <mf-status-dot
                          [tone]="serverView(row.serverStatus).tone"
                          [pulse]="!!serverView(row.serverStatus).pulse"
                        />
                        {{ serverView(row.serverStatus).label }}
                      </span>
                    </ng-template>
                    <ng-template mfCell="tools" [mfCellOf]="p.items" let-row>
                      <span class="tabular-nums"
                        >{{ row.enabledToolCount }}/{{ row.toolCount }}</span
                      >
                      @if (row.pendingApprovalCount > 0) {
                        <mf-badge tone="warning" class="ml-1.5"
                          >{{ row.pendingApprovalCount }} pending</mf-badge
                        >
                      }
                    </ng-template>
                    <ng-template mfCell="version" [mfCellOf]="p.items" let-row>
                      @if (row.latestVersion; as v) {
                        <mf-badge [tone]="versionView(v.status).tone" [mono]="true"
                          >v{{ v.semver }}</mf-badge
                        >
                      } @else {
                        <span class="text-fg-subtle">—</span>
                      }
                    </ng-template>
                    <ng-template mfCell="actions" [mfCellOf]="p.items" let-row>
                      <mf-menu-button
                        [items]="actionMap().get(row.id) ?? []"
                        [label]="'Actions for ' + row.name"
                      />
                    </ng-template>
                  </mf-data-table>
                </mf-card>
              }
              <mf-pagination
                class="mt-4"
                [(page)]="pageIndex"
                [size]="p.size"
                [totalItems]="p.totalItems"
                [totalPages]="p.totalPages"
              />
            </div>
          }
        }
      </div>
    </div>
  `,
})
export class ProjectsPage {
  private readonly api = inject(ProjectsApi);
  private readonly org = inject(OrgContextService);
  private readonly context = inject(ProjectContextService);
  private readonly actions = inject(ProjectActions);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  private readonly initial = this.route.snapshot.queryParamMap;

  protected readonly search = signal(this.initial.get('q') ?? '');
  protected readonly status = signal<ProjectStatus | ''>(
    (this.initial.get('status') as ProjectStatus | null) ?? '',
  );
  protected readonly language = signal<Language | ''>(
    (this.initial.get('language') as Language | null) ?? '',
  );
  protected readonly sort = signal(this.initial.get('sort') ?? 'updatedAt,desc');
  private readonly query = toSignal(
    toObservable(this.search).pipe(debounceTime(300), distinctUntilChanged()),
    {
      initialValue: this.search(),
    },
  );

  /** Any filter change goes back to the first page; the first value comes from the URL. */
  protected readonly pageIndex = linkedSignal<string, number>({
    source: () => [this.query().trim(), this.status(), this.language(), this.sort()].join('|'),
    computation: (_filters, previous) =>
      previous ? 0 : Math.max(0, Number(this.initial.get('page') ?? 0) || 0),
  });
  protected readonly view = signal<ViewMode>(readStored(VIEW_KEY) === 'list' ? 'list' : 'grid');

  protected readonly sorts = SORTS;
  protected readonly statusOptions: SelectOption<ProjectStatus | ''>[] = [
    { value: '', label: 'Any status' },
    { value: 'ACTIVE', label: 'Active' },
    { value: 'DRAFT', label: 'Draft' },
    { value: 'ARCHIVED', label: 'Archived' },
  ];
  protected readonly languageOptions: SelectOption<Language | ''>[] = [
    { value: '', label: 'Any language' },
    { value: 'python', label: 'Python' },
    { value: 'typescript', label: 'TypeScript' },
  ];
  protected readonly viewOptions: SegmentOption<ViewMode>[] = [
    { value: 'grid', label: 'Grid', icon: 'layout-grid' },
    { value: 'list', label: 'List', icon: 'list' },
  ];

  protected readonly columns: Column<ProjectSummary>[] = [
    { key: 'name', label: 'Project', sortable: true, mobile: 'title' },
    { key: 'status', label: 'Status', width: '110px' },
    { key: 'server', label: 'Server', width: '140px' },
    { key: 'tools', label: 'Tools', width: '150px', showFrom: 'lg' },
    { key: 'version', label: 'Version', width: '110px', showFrom: 'lg' },
    {
      key: 'updatedAt',
      label: 'Updated',
      sortable: true,
      width: '130px',
      value: (row) => formatRelative(row.updatedAt),
    },
    { key: 'actions', label: '', width: '52px', align: 'right', mobile: 'actions' },
  ];

  protected readonly projects = rxResource({
    params: () => ({
      organizationId: this.org.currentId() ?? undefined,
      q: this.query().trim() || undefined,
      status: this.status() || undefined,
      language: this.language() || undefined,
      sort: this.sort(),
      page: this.pageIndex(),
      size: PAGE_SIZE,
    }),
    stream: ({ params }) => this.api.list(params),
  });

  protected readonly page = computed(() =>
    this.projects.hasValue() ? this.projects.value() : null,
  );

  protected readonly hasFilters = computed(
    () => !!(this.query().trim() || this.status() || this.language()),
  );

  protected readonly tableSort = computed<SortState | null>(() => {
    const [key, direction] = this.sort().split(',');
    return key === 'name' || key === 'updatedAt'
      ? { key, direction: direction === 'asc' ? 'asc' : 'desc' }
      : null;
  });

  protected readonly actionMap = computed(
    () => new Map((this.page()?.items ?? []).map((p) => [p.id, this.actionsFor(p)])),
  );

  constructor() {
    effect(() => {
      const queryParams = {
        q: this.query().trim() || null,
        status: this.status() || null,
        language: this.language() || null,
        sort: this.sort() === 'updatedAt,desc' ? null : this.sort(),
        page: this.pageIndex() || null,
      };
      untracked(
        () =>
          void this.router.navigate([], {
            queryParams,
            replaceUrl: true,
            queryParamsHandling: 'merge',
          }),
      );
    });

    effect(() => writeStored(VIEW_KEY, this.view()));

    // Clamp when the last item of the last page is removed.
    effect(() => {
      const p = this.page();
      if (p && p.totalPages > 0 && p.page >= p.totalPages)
        untracked(() => this.pageIndex.set(p.totalPages - 1));
    });
  }

  protected trackById = (row: ProjectSummary) => row.id;
  protected serverView = serverStatusView;
  protected statusView = projectStatusView;
  protected versionView = versionStatusView;

  protected clearFilters(): void {
    this.search.set('');
    this.status.set('');
    this.language.set('');
  }

  protected onTableSort(state: SortState | null): void {
    this.sort.set(state ? `${state.key},${state.direction}` : 'updatedAt,desc');
  }

  protected open(project: ProjectSummary): void {
    this.context.set(project.id);
    void this.router.navigate(['/projects', project.id, 'builder', 'overview']);
  }

  private actionsFor(project: ProjectSummary): MenuAction[] {
    const admin = project.myRole === 'ADMIN';
    const editor = admin || project.myRole === 'EDITOR';
    return [
      { label: 'Open in builder', icon: 'blocks', run: () => this.open(project) },
      {
        label: 'Open in playground',
        icon: 'flask-conical',
        run: () =>
          void this.router.navigate(['/playground'], { queryParams: { project: project.id } }),
      },
      {
        label: 'Clone',
        icon: 'copy',
        disabled: !editor,
        hint: 'Requires the Editor role',
        run: () => void this.actions.clone(project),
      },
      {
        label: 'Export YAML',
        icon: 'download',
        separatorBefore: true,
        run: () => void this.actions.export(project, 'yaml'),
      },
      {
        label: 'Export JSON',
        icon: 'file-json',
        run: () => void this.actions.export(project, 'json'),
      },
      project.status === 'ARCHIVED'
        ? {
            label: 'Restore',
            icon: 'archive-restore',
            separatorBefore: true,
            disabled: !editor,
            hint: 'Requires the Editor role',
            run: () => void this.refreshAfter(this.actions.restore(project)),
          }
        : {
            label: 'Archive',
            icon: 'archive',
            separatorBefore: true,
            disabled: !editor,
            hint: 'Requires the Editor role',
            run: () => void this.refreshAfter(this.actions.archive(project)),
          },
      {
        label: 'Delete',
        icon: 'trash',
        danger: true,
        disabled: !admin,
        hint: 'Requires the project Admin role',
        run: () => void this.refreshAfter(this.actions.delete(project)),
      },
    ];
  }

  private async refreshAfter(action: Promise<unknown>): Promise<void> {
    if (await action) this.projects.reload();
  }
}
