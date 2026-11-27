import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  Directive,
  TemplateRef,
  computed,
  contentChildren,
  inject,
  input,
  model,
  output,
} from '@angular/core';
import { IconComponent } from './icon/icon';
import type { IconName } from './icon/icons';
import { SkeletonComponent } from './misc';

export type SortDirection = 'asc' | 'desc';

export interface SortState {
  key: string;
  direction: SortDirection;
}

export interface Column<T> {
  key: string;
  label: string;
  sortable?: boolean;
  align?: 'left' | 'right';
  width?: string;
  /** Table layout: hide the column below this breakpoint. */
  showFrom?: 'lg' | 'xl';
  /** Card layout (mobile): `title` renders as the card heading, `hidden` skips the field. */
  mobile?: 'title' | 'hidden' | 'actions';
  mono?: boolean;
  value?: (row: T) => string | number | null | undefined;
}

export interface CellContext<T> {
  $implicit: T;
  index: number;
}

/**
 * Custom cell template: `<ng-template mfCell="name" [mfCellOf]="rows" let-row>…</ng-template>`.
 * `mfCellOf` only exists so the template type checker can infer the row type.
 */
@Directive({ selector: 'ng-template[mfCell]' })
export class CellDefDirective<T = unknown> {
  readonly mfCell = input.required<string>();
  readonly mfCellOf = input<readonly T[] | null | undefined>(undefined);
  readonly template = inject<TemplateRef<CellContext<T>>>(TemplateRef);

  static ngTemplateContextGuard<T>(_dir: CellDefDirective<T>, ctx: unknown): ctx is CellContext<T> {
    return true;
  }
}

/**
 * Sortable table that collapses into stacked cards below `md`. Sorting is delegated to the
 * parent through the `sort` model so it works for server- and client-side data alike.
 */
@Component({
  selector: 'mf-data-table',
  imports: [NgTemplateOutlet, IconComponent, SkeletonComponent],
  host: { class: 'block min-w-0' },
  template: `
    <div class="hidden overflow-x-auto md:block">
      <table class="w-full border-collapse text-left text-[13px]">
        @if (caption()) {
          <caption class="sr-only">
            {{
              caption()
            }}
          </caption>
        }
        <thead>
          <tr class="border-b border-line">
            @for (col of columns(); track col.key) {
              <th
                scope="col"
                [class]="headClass(col)"
                [style.width]="col.width ?? null"
                [attr.aria-sort]="ariaSort(col)"
              >
                @if (col.sortable) {
                  <button
                    type="button"
                    class="group inline-flex items-center gap-1 rounded-sm transition-colors hover:text-fg"
                    [class.text-fg]="sort()?.key === col.key"
                    (click)="toggleSort(col)"
                  >
                    {{ col.label }}
                    <mf-icon
                      [name]="sortIcon(col)"
                      class="size-3 opacity-60 group-hover:opacity-100"
                    />
                  </button>
                } @else {
                  <span [class.sr-only]="col.mobile === 'actions'">{{ col.label }}</span>
                }
              </th>
            }
          </tr>
        </thead>
        <tbody>
          @if (loading()) {
            @for (i of skeleton(); track i) {
              <tr class="border-b border-line/60 last:border-0">
                @for (col of columns(); track col.key) {
                  <td [class]="cellClass(col)">
                    <mf-skeleton
                      class="h-3.5"
                      [style.width.%]="col.mobile === 'actions' ? 30 : 70 - ((i * 7) % 30)"
                    />
                  </td>
                }
              </tr>
            }
          } @else {
            @for (row of rows(); track trackBy()(row); let i = $index) {
              <tr
                class="border-b border-line/60 transition-colors duration-150 last:border-0 hover:bg-elevated/50"
                [class.cursor-pointer]="rowClickable()"
                (click)="onRowClick(row, $event)"
              >
                @for (col of columns(); track col.key) {
                  <td [class]="cellClass(col)">
                    <ng-container
                      *ngTemplateOutlet="
                        cellTemplate(col.key) ?? plain;
                        context: { $implicit: row, index: i }
                      "
                    />
                    <ng-template #plain>{{ display(row, col) }}</ng-template>
                  </td>
                }
              </tr>
            }
          }
        </tbody>
      </table>
    </div>

    <ul class="divide-y divide-line md:hidden" [attr.aria-label]="caption()">
      @if (loading()) {
        @for (i of skeleton(); track i) {
          <li class="space-y-2 px-4 py-3.5">
            <mf-skeleton class="h-4 w-1/2" />
            <mf-skeleton class="h-3 w-3/4" />
          </li>
        }
      } @else {
        @for (row of rows(); track trackBy()(row); let i = $index) {
          <li
            class="px-4 py-3.5"
            [class.cursor-pointer]="rowClickable()"
            (click)="onRowClick(row, $event)"
          >
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 flex-1 text-[13px] font-medium text-fg">
                @if (titleColumn(); as col) {
                  <ng-container
                    *ngTemplateOutlet="
                      cellTemplate(col.key) ?? plainTitle;
                      context: { $implicit: row, index: i }
                    "
                  />
                  <ng-template #plainTitle>{{ display(row, col) }}</ng-template>
                }
              </div>
              @if (actionsColumn(); as col) {
                <div class="-mt-1 -mr-2 shrink-0">
                  <ng-container
                    *ngTemplateOutlet="
                      cellTemplate(col.key) ?? null;
                      context: { $implicit: row, index: i }
                    "
                  />
                </div>
              }
            </div>
            <dl class="mt-2 grid grid-cols-2 gap-x-4 gap-y-2">
              @for (col of cardColumns(); track col.key) {
                <div class="min-w-0">
                  <dt class="text-2xs tracking-wide text-fg-subtle uppercase">{{ col.label }}</dt>
                  <dd
                    class="mt-0.5 min-w-0 truncate text-[13px] text-fg-muted"
                    [class.font-mono]="col.mono"
                  >
                    <ng-container
                      *ngTemplateOutlet="
                        cellTemplate(col.key) ?? plainCard;
                        context: { $implicit: row, index: i }
                      "
                    />
                    <ng-template #plainCard>{{ display(row, col) }}</ng-template>
                  </dd>
                </div>
              }
            </dl>
          </li>
        }
      }
    </ul>
  `,
})
export class DataTableComponent<T> {
  readonly columns = input.required<Column<T>[]>();
  readonly rows = input.required<T[]>();
  readonly trackBy = input<(row: T) => unknown>((row: T) => row);
  readonly sort = model<SortState | null>(null);
  readonly loading = input(false);
  readonly skeletonRows = input(5);
  readonly rowClickable = input(false);
  readonly caption = input<string | null>(null);
  readonly rowClick = output<T>();

  private readonly cells = contentChildren(CellDefDirective);
  private readonly cellMap = computed(
    () => new Map(this.cells().map((c) => [c.mfCell(), c.template as TemplateRef<CellContext<T>>])),
  );

  protected readonly skeleton = computed(() =>
    Array.from({ length: this.skeletonRows() }, (_, i) => i),
  );
  protected readonly titleColumn = computed(
    () => this.columns().find((c) => c.mobile === 'title') ?? this.columns()[0],
  );
  protected readonly actionsColumn = computed(
    () => this.columns().find((c) => c.mobile === 'actions') ?? null,
  );
  protected readonly cardColumns = computed(() => {
    const title = this.titleColumn();
    return this.columns().filter(
      (c) => c !== title && c.mobile !== 'hidden' && c.mobile !== 'actions',
    );
  });

  protected cellTemplate(key: string): TemplateRef<CellContext<T>> | null {
    return this.cellMap().get(key) ?? null;
  }

  protected display(row: T, col: Column<T>): string {
    const value = col.value ? col.value(row) : (row as Record<string, unknown>)[col.key];
    return value === null || value === undefined || value === '' ? '—' : String(value);
  }

  protected headClass(col: Column<T>): string {
    const visibility =
      col.showFrom === 'lg'
        ? 'hidden lg:table-cell'
        : col.showFrom === 'xl'
          ? 'hidden xl:table-cell'
          : '';
    return `h-10 px-4 text-xs font-medium whitespace-nowrap text-fg-subtle ${col.align === 'right' ? 'text-right' : ''} ${visibility}`;
  }

  protected cellClass(col: Column<T>): string {
    const visibility =
      col.showFrom === 'lg'
        ? 'hidden lg:table-cell'
        : col.showFrom === 'xl'
          ? 'hidden xl:table-cell'
          : '';
    return `px-4 py-3 align-middle ${col.align === 'right' ? 'text-right' : ''} ${col.mono ? 'font-mono text-xs' : ''} ${visibility}`;
  }

  protected ariaSort(col: Column<T>): string | null {
    if (!col.sortable) return null;
    const sort = this.sort();
    if (sort?.key !== col.key) return 'none';
    return sort.direction === 'asc' ? 'ascending' : 'descending';
  }

  protected sortIcon(col: Column<T>): IconName {
    const sort = this.sort();
    if (sort?.key !== col.key) return 'arrow-up-down';
    return sort.direction === 'asc' ? 'arrow-up' : 'arrow-down';
  }

  protected toggleSort(col: Column<T>): void {
    const sort = this.sort();
    if (sort?.key === col.key)
      this.sort.set({ key: col.key, direction: sort.direction === 'asc' ? 'desc' : 'asc' });
    else this.sort.set({ key: col.key, direction: 'asc' });
  }

  protected onRowClick(row: T, event: MouseEvent): void {
    if (!this.rowClickable()) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('a, button, input, select, textarea, [role="menu"], [data-no-row-click]'))
      return;
    this.rowClick.emit(row);
  }
}

/** Client-side sort helper for tables whose data is already loaded. */
export function sortRows<T>(
  rows: readonly T[],
  sort: SortState | null,
  accessor: (row: T, key: string) => unknown,
): T[] {
  if (!sort) return [...rows];
  const factor = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = accessor(a, sort.key);
    const vb = accessor(b, sort.key);
    if (va === vb) return 0;
    if (va === null || va === undefined) return 1;
    if (vb === null || vb === undefined) return -1;
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * factor;
    return (
      String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' }) *
      factor
    );
  });
}
