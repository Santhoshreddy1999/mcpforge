import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { rxResource, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { debounceTime } from 'rxjs';
import { ApiError } from '../../core/api/api-error';
import { ToolsApi } from '../../core/api/tools.api';
import { ProjectContextService } from '../../core/context/project-context.service';
import type { ProjectRole, Tool } from '../../core/models/api';
import type { ApprovalStatus, Operation } from '../../core/models/manifest';
import { ToastService } from '../../core/notify/toast.service';
import { formatRelative } from '../../core/util/format';
import { projectCapabilities, ROLE_HINT } from '../../core/util/roles';
import { approvalView, operationView } from '../../core/util/status';
import { BadgeComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CardComponent } from '../../shared/ui/card';
import {
  CellDefDirective,
  DataTableComponent,
  sortRows,
  type Column,
  type SortState,
} from '../../shared/ui/data-table';
import { ConfirmService } from '../../shared/ui/dialog/confirm';
import { SwitchComponent } from '../../shared/ui/form/checkbox';
import { InputComponent } from '../../shared/ui/form/input';
import { SelectComponent, type SelectOption } from '../../shared/ui/form/select';
import { MenuButtonComponent, type MenuAction } from '../../shared/ui/menu';
import { EmptyStateComponent, ErrorStateComponent } from '../../shared/ui/states';

export type ApprovalFilter = '' | ApprovalStatus;
type EnabledFilter = '' | 'enabled' | 'disabled';

const OPERATION_OPTIONS: SelectOption<Operation>[] = [
  { value: 'read', label: 'Read' },
  { value: 'write', label: 'Write' },
  { value: 'destructive', label: 'Destructive' },
];
const APPROVAL_OPTIONS: SelectOption<ApprovalStatus>[] = [
  { value: 'pending', label: 'Pending approval' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'not_required', label: 'No approval needed' },
];
const ENABLED_OPTIONS: SelectOption<'enabled' | 'disabled'>[] = [
  { value: 'enabled', label: 'Enabled' },
  { value: 'disabled', label: 'Disabled' },
];

const HANDLER_LABELS: Record<Tool['handlerType'], string> = {
  http: 'REST',
  sql: 'SQL',
  mongo: 'MongoDB',
  redis: 'Redis',
  filesystem: 'Files',
  llm: 'LLM',
  static: 'Static',
  code: 'Code',
};

/** Tool table with filters, quick enable/approve actions and empty states. */
@Component({
  selector: 'mf-tool-list',
  imports: [
    RouterLink,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    CellDefDirective,
    DataTableComponent,
    SwitchComponent,
    InputComponent,
    SelectComponent,
    MenuButtonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
  ],
  host: { class: 'block space-y-4' },
  template: `
    @if (summary(); as s) {
      <div class="flex flex-wrap gap-x-5 gap-y-1 text-xs text-fg-muted" aria-live="polite">
        <span
          ><strong class="font-semibold text-fg tabular-nums">{{ s.total }}</strong> tools</span
        >
        <span
          ><strong class="font-semibold text-fg tabular-nums">{{ s.registered }}</strong> in
          generated servers</span
        >
        @if (s.pending) {
          <button
            type="button"
            class="text-warning hover:underline"
            (click)="approval.set('pending')"
          >
            {{ s.pending }} waiting for approval
          </button>
        }
        @if (s.disabled) {
          <span>{{ s.disabled }} disabled</span>
        }
      </div>
    }

    <div class="flex flex-wrap items-center gap-2">
      <mf-input
        class="w-full sm:w-64"
        type="search"
        icon="search"
        placeholder="Search name or description"
        ariaLabel="Search tools"
        [clearable]="true"
        [(value)]="query"
      />
      <mf-select
        class="w-36"
        size="sm"
        ariaLabel="Operation"
        placeholder="Any operation"
        [options]="operationOptions"
        [(value)]="operation"
      />
      <mf-select
        class="w-44"
        size="sm"
        ariaLabel="Approval"
        placeholder="Any approval"
        [options]="approvalOptions"
        [(value)]="approval"
        data-testid="approval-filter"
      />
      <mf-select
        class="w-32"
        size="sm"
        ariaLabel="Enabled"
        placeholder="Any status"
        [options]="enabledOptions"
        [(value)]="enabledFilter"
      />
      @if (filtered()) {
        <button mfButton size="sm" variant="ghost" icon="x" type="button" (click)="clearFilters()">
          Clear
        </button>
      }
      <span class="flex-1"></span>
      <ng-content select="[listActions]" />
      <button
        mfButton
        variant="primary"
        icon="plus"
        type="button"
        [disabled]="!caps().canEdit"
        (click)="create.emit()"
        data-testid="new-tool"
      >
        New tool
      </button>
    </div>

    <mf-card [padded]="false">
      @if (tools.error() && !rows().length) {
        <mf-error-state
          [error]="tools.error()"
          title="Tools couldn’t be loaded"
          (retry)="tools.reload()"
        />
      } @else if (!tools.isLoading() && tools.hasValue() && !visible().length) {
        @if (filtered()) {
          <mf-empty-state
            icon="filter"
            title="No tools match"
            description="Try a different search or clear the filters."
            [compact]="true"
          >
            <button mfButton size="sm" type="button" (click)="clearFilters()">Clear filters</button>
          </mf-empty-state>
        } @else {
          <mf-empty-state
            icon="wrench"
            title="No tools yet"
            description="Tools are the actions an AI client can take — query a database, call an API, run your code."
          >
            <button
              mfButton
              variant="primary"
              icon="plus"
              type="button"
              [disabled]="!caps().canEdit"
              (click)="create.emit()"
              data-testid="empty-new-tool"
            >
              Create a tool
            </button>
            <a
              mfButton
              icon="sparkles"
              routerLink="/assistant"
              [queryParams]="{ project: projectId(), task: 'generate_tool' }"
              >Generate with AI</a
            >
          </mf-empty-state>
        }
      } @else {
        <mf-data-table
          [columns]="columns"
          [rows]="visible()"
          [loading]="tools.isLoading() && !rows().length"
          [trackBy]="trackById"
          [(sort)]="sort"
          [rowClickable]="true"
          (rowClick)="open.emit($event)"
          caption="Tools"
          data-testid="tool-table"
        >
          <ng-template mfCell="name" [mfCellOf]="visible()" let-t>
            <div class="min-w-0">
              <p class="truncate font-mono text-[13px] font-medium text-fg">{{ t.name }}</p>
              <p class="mt-0.5 line-clamp-1 max-w-md text-xs text-fg-muted">
                {{ t.title || t.description }}
              </p>
            </div>
          </ng-template>
          <ng-template mfCell="operation" [mfCellOf]="visible()" let-t>
            <mf-badge [tone]="op(t.operation).tone" [icon]="op(t.operation).icon">{{
              op(t.operation).label
            }}</mf-badge>
          </ng-template>
          <ng-template mfCell="approval" [mfCellOf]="visible()" let-t>
            @if (t.approval.status === 'not_required') {
              <span class="text-xs text-fg-subtle">—</span>
            } @else {
              <mf-badge [tone]="approvalView(t.approval.status).tone">{{
                approvalView(t.approval.status).label
              }}</mf-badge>
            }
          </ng-template>
          <ng-template mfCell="handler" [mfCellOf]="visible()" let-t>
            <span class="inline-flex items-center gap-1.5 text-xs text-fg-muted">
              {{ handlerLabel(t.handlerType) }}
              @if (t.integrationKey) {
                <span class="font-mono text-2xs text-fg-subtle">{{ t.integrationKey }}</span>
              }
            </span>
          </ng-template>
          <ng-template mfCell="enabled" [mfCellOf]="visible()" let-t>
            <div data-no-row-click>
              <mf-switch
                [hasLabel]="false"
                [ariaLabel]="(t.enabled ? 'Disable ' : 'Enable ') + t.name"
                [checked]="t.enabled"
                [disabled]="!caps().canEdit || busy().has(t.id)"
                (checkedChange)="setEnabled(t, $event)"
              />
            </div>
          </ng-template>
          <ng-template mfCell="updatedAt" [mfCellOf]="visible()" let-t>
            <span class="text-xs text-fg-muted" [title]="t.updatedAt">{{
              relative(t.updatedAt)
            }}</span>
          </ng-template>
          <ng-template mfCell="actions" [mfCellOf]="visible()" let-t>
            <mf-menu-button [items]="actionsFor(t)" [label]="'Actions for ' + t.name" />
          </ng-template>
        </mf-data-table>
      }
    </mf-card>
  `,
})
export class ToolListComponent {
  private readonly api = inject(ToolsApi);
  private readonly context = inject(ProjectContextService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  readonly projectId = input.required<string>();
  /** Role in the project; defaults to the current project context. */
  readonly role = input<ProjectRole | null>(null);
  readonly initialApproval = input<ApprovalFilter>('');

  readonly open = output<Tool>();
  readonly test = output<Tool>();
  readonly create = output<void>();

  protected readonly operationOptions = OPERATION_OPTIONS;
  protected readonly approvalOptions = APPROVAL_OPTIONS;
  protected readonly enabledOptions = ENABLED_OPTIONS;
  protected readonly op = operationView;
  protected readonly approvalView = approvalView;
  protected readonly relative = (iso: string) => formatRelative(iso);
  protected readonly trackById = (t: Tool) => t.id;

  protected readonly caps = computed(() =>
    projectCapabilities(this.role() ?? this.context.current()?.myRole),
  );

  protected readonly query = signal('');
  private readonly debouncedQuery = toSignal(toObservable(this.query).pipe(debounceTime(250)), {
    initialValue: '',
  });
  protected readonly operation = signal<Operation | ''>('');
  protected readonly approval = linkedSignal<ApprovalFilter>(() => this.initialApproval());
  protected readonly enabledFilter = signal<EnabledFilter>('');
  protected readonly sort = signal<SortState | null>(null);
  protected readonly busy = signal<ReadonlySet<string>>(new Set());

  protected readonly tools = rxResource({
    params: () => ({
      projectId: this.projectId(),
      q: this.debouncedQuery().trim() || undefined,
      operation: this.operation() || undefined,
      enabled: this.enabledFilter() === '' ? undefined : this.enabledFilter() === 'enabled',
    }),
    stream: ({ params }) =>
      this.api.list(params.projectId, {
        q: params.q,
        operation: params.operation,
        enabled: params.enabled,
      }),
  });
  /** Last loaded rows, kept while a new query loads and patched after quick actions. */
  protected readonly rows = linkedSignal<Tool[] | undefined, Tool[]>({
    source: () => (this.tools.hasValue() ? this.tools.value() : undefined),
    computation: (value, previous) => value ?? previous?.value ?? [],
  });
  protected readonly visible = computed(() => {
    const approval = this.approval();
    const rows = approval ? this.rows().filter((t) => t.approval.status === approval) : this.rows();
    return sortRows(rows, this.sort(), (t, key) =>
      key === 'updatedAt' ? t.updatedAt : key === 'name' ? t.name : t.operation,
    );
  });
  protected readonly filtered = computed(
    () => !!(this.query().trim() || this.operation() || this.approval() || this.enabledFilter()),
  );
  protected readonly summary = computed(() => {
    if (this.filtered() || !this.tools.hasValue()) return null;
    const rows = this.rows();
    return {
      total: rows.length,
      registered: rows.filter((t) => t.registered).length,
      pending: rows.filter((t) => t.approval.status === 'pending').length,
      disabled: rows.filter((t) => !t.enabled).length,
    };
  });

  protected readonly columns: Column<Tool>[] = [
    { key: 'name', label: 'Tool', sortable: true, mobile: 'title' },
    { key: 'operation', label: 'Operation', sortable: true, width: '130px' },
    { key: 'approval', label: 'Approval', width: '170px' },
    { key: 'handler', label: 'Handler', showFrom: 'lg', width: '170px' },
    { key: 'enabled', label: 'Enabled', width: '90px' },
    { key: 'updatedAt', label: 'Updated', sortable: true, showFrom: 'xl', width: '120px' },
    { key: 'actions', label: 'Actions', mobile: 'actions', align: 'right', width: '56px' },
  ];

  reload(): void {
    this.tools.reload();
  }

  protected handlerLabel(type: Tool['handlerType']): string {
    return HANDLER_LABELS[type] ?? type;
  }

  protected clearFilters(): void {
    this.query.set('');
    this.operation.set('');
    this.approval.set('');
    this.enabledFilter.set('');
  }

  protected actionsFor(t: Tool): MenuAction[] {
    const { canEdit, isAdmin } = this.caps();
    const actions: MenuAction[] = [
      { label: 'Open editor', icon: 'square-pen', run: () => this.open.emit(t) },
      { label: 'Test', icon: 'flask-conical', run: () => this.test.emit(t) },
      {
        label: 'Duplicate',
        icon: 'copy-plus',
        disabled: !canEdit,
        hint: ROLE_HINT.edit,
        run: () => this.duplicate(t),
      },
      {
        label: t.enabled ? 'Disable' : 'Enable',
        icon: t.enabled ? 'circle-pause' : 'circle-play',
        disabled: !canEdit,
        hint: ROLE_HINT.edit,
        run: () => this.setEnabled(t, !t.enabled),
      },
    ];
    if (t.approval.status === 'pending' || t.approval.status === 'rejected') {
      actions.push({
        label: 'Approve',
        icon: 'badge-check',
        separatorBefore: true,
        disabled: !isAdmin,
        hint: ROLE_HINT.admin,
        run: () => void this.decide(t, 'approve'),
      });
      if (t.approval.status === 'pending')
        actions.push({
          label: 'Reject',
          icon: 'ban',
          disabled: !isAdmin,
          hint: ROLE_HINT.admin,
          run: () => void this.decide(t, 'reject'),
        });
    }
    actions.push({
      label: 'Delete',
      icon: 'trash',
      danger: true,
      separatorBefore: true,
      disabled: !canEdit,
      hint: ROLE_HINT.edit,
      run: () => void this.remove(t),
    });
    return actions;
  }

  protected setEnabled(t: Tool, enabled: boolean): void {
    this.mark(t.id, true);
    this.api.patch(this.projectId(), t.id, { enabled }).subscribe({
      next: (updated) => {
        this.mark(t.id, false);
        this.replace(updated);
        this.context.reload();
      },
      error: () => this.mark(t.id, false),
    });
  }

  private duplicate(t: Tool): void {
    this.api.duplicate(this.projectId(), t.id).subscribe({
      next: (copy) => {
        this.toast.success(`Duplicated as ${copy.name}`);
        this.tools.reload();
        this.context.reload();
      },
      error: (err: unknown) => this.toast.apiError(err, 'Couldn’t duplicate the tool'),
    });
  }

  private async decide(t: Tool, decision: 'approve' | 'reject'): Promise<void> {
    const ok = await this.confirm.confirm({
      title: decision === 'approve' ? `Approve ${t.name}?` : `Reject ${t.name}?`,
      message:
        decision === 'approve'
          ? `This ${t.operation} tool will be included the next time a version is generated. Review its handler before approving.`
          : 'The tool stays in the project but is left out of generated servers.',
      confirmLabel: decision === 'approve' ? 'Approve' : 'Reject',
      tone: decision === 'approve' ? 'primary' : 'danger',
    });
    if (!ok) return;
    const request =
      decision === 'approve'
        ? this.api.approve(this.projectId(), t.id)
        : this.api.reject(this.projectId(), t.id);
    request.subscribe((updated) => {
      this.replace(updated);
      this.context.reload();
      this.toast.success(decision === 'approve' ? `${t.name} approved` : `${t.name} rejected`);
    });
  }

  private async remove(t: Tool): Promise<void> {
    const ok = await this.confirm.confirm({
      title: `Delete ${t.name}?`,
      message: 'The tool and its revision history are removed. Already generated versions keep it.',
      confirmLabel: 'Delete tool',
      tone: 'danger',
    });
    if (!ok) return;
    this.api.delete(this.projectId(), t.id).subscribe({
      next: () => {
        this.rows.update((rows) => rows.filter((r) => r.id !== t.id));
        this.toast.success(`${t.name} deleted`);
        this.context.reload();
      },
      error: (err: unknown) => {
        const e = ApiError.from(err);
        this.toast.error(
          e.status === 409 ? 'Other tools depend on this one' : 'Couldn’t delete the tool',
          e.detail,
        );
      },
    });
  }

  private replace(updated: Tool): void {
    this.rows.update((rows) => rows.map((r) => (r.id === updated.id ? updated : r)));
  }

  private mark(id: string, on: boolean): void {
    this.busy.update((set) => {
      const next = new Set(set);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }
}
