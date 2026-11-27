import { Component, computed, inject, input, linkedSignal, model, signal } from '@angular/core';
import { rxResource, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { debounceTime, distinctUntilChanged } from 'rxjs';
import { MonitoringApi } from '../../core/api/monitoring.api';
import type { ExecutionSource, ExecutionStatus } from '../../core/models/api';
import { formatDateTime, formatDuration, formatRelative } from '../../core/util/format';
import { prettyJson } from '../../core/util/json';
import { BadgeComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CodeBlockComponent } from '../../shared/ui/code/code-block';
import { InputComponent } from '../../shared/ui/form/input';
import { SelectComponent, type SelectOption } from '../../shared/ui/form/select';
import { IconComponent } from '../../shared/ui/icon/icon';
import { KeyValueComponent, KeyValueListComponent } from '../../shared/ui/key-value';
import { SkeletonComponent } from '../../shared/ui/misc';
import { PaginationComponent } from '../../shared/ui/pagination';
import { EmptyStateComponent, ErrorStateComponent } from '../../shared/ui/states';
import { executionStatusView } from './monitoring-shared';

const PAGE_SIZE = 25;

export interface ExecutionFilters {
  status: ExecutionStatus | '';
  source: ExecutionSource | '';
  target: string;
}

/** Paged, filterable execution log of one project. */
@Component({
  selector: 'mf-execution-explorer',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CodeBlockComponent,
    InputComponent,
    SelectComponent,
    IconComponent,
    KeyValueComponent,
    KeyValueListComponent,
    SkeletonComponent,
    PaginationComponent,
    EmptyStateComponent,
    ErrorStateComponent,
  ],
  host: { class: 'block' },
  template: `
    <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <mf-input
        class="sm:w-64"
        icon="search"
        type="search"
        ariaLabel="Filter by tool, resource or prompt"
        placeholder="Tool, resource or prompt"
        [clearable]="true"
        [mono]="true"
        [value]="filters().target"
        (valueChange)="patch({ target: $event })"
      />
      <mf-select
        class="w-36"
        size="sm"
        ariaLabel="Status"
        [options]="statusOptions"
        [value]="filters().status"
        (valueChange)="patch({ status: $event })"
        data-testid="execution-status-filter"
      />
      <mf-select
        class="w-36"
        size="sm"
        ariaLabel="Source"
        [options]="sourceOptions"
        [value]="filters().source"
        (valueChange)="patch({ source: $event })"
      />
      @if (hasFilters()) {
        <button
          mfButton
          variant="ghost"
          size="sm"
          icon="x"
          type="button"
          (click)="filters.set({ status: '', source: '', target: '' })"
        >
          Clear
        </button>
      }
      <button
        mfButton
        variant="ghost"
        size="sm"
        icon="refresh-cw"
        type="button"
        class="sm:ml-auto"
        [loading]="logs.isLoading()"
        (click)="logs.reload()"
      >
        Refresh
      </button>
    </div>

    <div class="mt-3">
      @if (logs.error()) {
        <mf-error-state
          [compact]="true"
          [error]="logs.error()"
          title="Executions couldn’t be loaded"
          (retry)="logs.reload()"
        />
      } @else if (!page()) {
        <div class="space-y-2">
          @for (i of [1, 2, 3, 4, 5]; track i) {
            <mf-skeleton class="h-11 w-full" />
          }
        </div>
      } @else if (page(); as p) {
        @if (!p.items.length) {
          <mf-empty-state
            [compact]="true"
            icon="scroll-text"
            [title]="hasFilters() ? 'No executions match' : 'No executions recorded'"
            [description]="
              hasFilters()
                ? 'Try a different filter.'
                : 'Calls from AI clients, the Playground and tool tests are logged here with their status and duration.'
            "
          />
        } @else {
          <ul
            class="divide-y divide-line overflow-hidden rounded-lg border border-line"
            [class.opacity-60]="logs.isLoading()"
            data-testid="execution-log"
          >
            @for (e of p.items; track e.id) {
              @let st = statusView(e.status);
              <li>
                <button
                  type="button"
                  class="flex w-full items-center gap-3 px-3 py-2.5 text-left text-[13px] transition-colors hover:bg-elevated/50"
                  [attr.aria-expanded]="expanded() === e.id"
                  (click)="toggle(e.id)"
                >
                  <mf-badge [tone]="st.tone" [dot]="true" class="w-20 shrink-0 justify-center">{{
                    st.label
                  }}</mf-badge>
                  <span class="min-w-0 flex-1">
                    <span class="block truncate font-mono text-fg">{{ e.target }}</span>
                    @if (e.errorMessage) {
                      <span class="block truncate text-xs text-danger"
                        >{{ e.errorCode ? e.errorCode + ': ' : '' }}{{ e.errorMessage }}</span
                      >
                    }
                  </span>
                  <span class="hidden shrink-0 text-xs text-fg-subtle sm:inline"
                    >{{ e.kind }} · {{ e.source }}</span
                  >
                  <span
                    class="w-16 shrink-0 text-right font-mono text-xs text-fg-muted tabular-nums"
                    >{{ duration(e.durationMs) }}</span
                  >
                  <span
                    class="hidden w-24 shrink-0 text-right text-xs text-fg-subtle md:inline"
                    [title]="dateTime(e.createdAt)"
                    >{{ relative(e.createdAt) }}</span
                  >
                  <mf-icon
                    name="chevron-down"
                    class="size-4 shrink-0 text-fg-subtle transition-transform duration-150"
                    [class.rotate-180]="expanded() === e.id"
                  />
                </button>
                @if (expanded() === e.id) {
                  <div
                    class="grid gap-4 border-t border-line bg-elevated/30 px-4 py-3 md:grid-cols-2"
                  >
                    <mf-kv-list>
                      <mf-kv label="When">{{ dateTime(e.createdAt) }}</mf-kv>
                      <mf-kv label="Kind">{{ e.kind }}</mf-kv>
                      <mf-kv label="Source">{{ e.source }}</mf-kv>
                      <mf-kv label="Principal">{{ e.principal || 'anonymous' }}</mf-kv>
                      @if (e.traceId) {
                        <mf-kv label="Trace ID" [mono]="true" [copy]="e.traceId">{{
                          e.traceId
                        }}</mf-kv>
                      }
                      @if (e.serverId) {
                        <mf-kv label="Server" [mono]="true">{{ e.serverId.slice(0, 8) }}</mf-kv>
                      }
                    </mf-kv-list>
                    <div class="min-w-0">
                      <p class="mf-label">
                        Arguments <span class="font-normal text-fg-subtle">(secrets redacted)</span>
                      </p>
                      @if (e.argumentsPreview) {
                        <mf-code-block
                          [code]="json(e.argumentsPreview)"
                          language="json"
                          [maxHeight]="220"
                        />
                      } @else {
                        <p class="text-xs text-fg-subtle">Not recorded.</p>
                      }
                    </div>
                  </div>
                }
              </li>
            }
          </ul>
          <mf-pagination
            class="mt-3"
            [(page)]="pageIndex"
            [size]="p.size"
            [totalItems]="p.totalItems"
            [totalPages]="p.totalPages"
          />
        }
      }
    </div>
  `,
})
export class ExecutionExplorerComponent {
  private readonly api = inject(MonitoringApi);

  readonly projectId = input.required<string>();
  readonly filters = model<ExecutionFilters>({ status: '', source: '', target: '' });

  protected readonly statusOptions: SelectOption<ExecutionStatus | ''>[] = [
    { value: '', label: 'Any status' },
    { value: 'SUCCESS', label: 'Success' },
    { value: 'ERROR', label: 'Error' },
    { value: 'DENIED', label: 'Denied' },
    { value: 'TIMEOUT', label: 'Timeout' },
  ];
  protected readonly sourceOptions: SelectOption<ExecutionSource | ''>[] = [
    { value: '', label: 'Any source' },
    { value: 'runtime', label: 'Runtime' },
    { value: 'playground', label: 'Playground' },
    { value: 'test', label: 'Tool tests' },
    { value: 'telemetry', label: 'Telemetry' },
  ];

  private readonly target = toSignal(
    toObservable(computed(() => this.filters().target)).pipe(
      debounceTime(250),
      distinctUntilChanged(),
    ),
    { initialValue: this.filters().target },
  );
  protected readonly pageIndex = linkedSignal<string, number>({
    source: () =>
      [this.projectId(), this.filters().status, this.filters().source, this.target()].join('|'),
    computation: () => 0,
  });
  protected readonly logs = rxResource({
    params: () => ({
      projectId: this.projectId(),
      status: this.filters().status || undefined,
      source: this.filters().source || undefined,
      target: this.target().trim() || undefined,
      page: this.pageIndex(),
    }),
    stream: ({ params }) =>
      this.api.executions(params.projectId, { ...params, size: PAGE_SIZE, sort: 'createdAt,desc' }),
  });
  protected readonly page = computed(() => (this.logs.hasValue() ? this.logs.value() : null));
  protected readonly hasFilters = computed(() => {
    const f = this.filters();
    return !!(f.status || f.source || f.target.trim());
  });
  protected readonly expanded = signal<number | null>(null);

  protected readonly statusView = executionStatusView;
  protected readonly duration = formatDuration;
  protected readonly relative = (iso: string) => formatRelative(iso);
  protected readonly dateTime = (iso: string) => formatDateTime(iso);

  protected patch(change: Partial<ExecutionFilters>): void {
    this.filters.update((f) => ({ ...f, ...change }));
  }

  protected toggle(id: number): void {
    this.expanded.update((current) => (current === id ? null : id));
  }

  protected json(value: unknown): string {
    return prettyJson(value);
  }

  reload(): void {
    this.logs.reload();
  }
}
