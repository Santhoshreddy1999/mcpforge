import { Component, computed, input, model } from '@angular/core';
import { formatInteger } from '../../core/util/format';
import { IconComponent } from './icon/icon';

type PageSlot = number | 'gap';

export function pageSlots(page: number, totalPages: number): PageSlot[] {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i);
  const slots: PageSlot[] = [0];
  const start = Math.max(1, page - 1);
  const end = Math.min(totalPages - 2, page + 1);
  if (start > 1) slots.push('gap');
  for (let i = start; i <= end; i++) slots.push(i);
  if (end < totalPages - 2) slots.push('gap');
  slots.push(totalPages - 1);
  return slots;
}

/** Zero-based pagination matching the API's `page`/`size` query parameters. */
@Component({
  selector: 'mf-pagination',
  imports: [IconComponent],
  host: { class: 'flex flex-col items-center justify-between gap-3 sm:flex-row' },
  template: `
    <p class="text-xs text-fg-subtle" aria-live="polite">
      @if (totalItems() > 0) {
        Showing <span class="tabular-nums text-fg-muted">{{ from() }}–{{ to() }}</span> of
        <span class="tabular-nums text-fg-muted">{{ total() }}</span>
      } @else {
        No results
      }
    </p>
    @if (totalPages() > 1) {
      <nav class="flex items-center gap-1" aria-label="Pagination">
        <button
          type="button"
          [class]="btn"
          [disabled]="page() === 0"
          (click)="go(page() - 1)"
          aria-label="Previous page"
        >
          <mf-icon name="chevron-left" class="size-4" />
        </button>
        @for (slot of slots(); track $index) {
          @if (slot === 'gap') {
            <span class="px-1 text-xs text-fg-subtle">…</span>
          } @else {
            <button
              type="button"
              [class]="
                btn + (slot === page() ? ' border-accent/40 bg-accent/12 text-accent-text' : '')
              "
              [attr.aria-current]="slot === page() ? 'page' : null"
              (click)="go(slot)"
            >
              {{ slot + 1 }}
            </button>
          }
        }
        <button
          type="button"
          [class]="btn"
          [disabled]="page() >= totalPages() - 1"
          (click)="go(page() + 1)"
          aria-label="Next page"
        >
          <mf-icon name="chevron-right" class="size-4" />
        </button>
      </nav>
    }
  `,
})
export class PaginationComponent {
  readonly page = model.required<number>();
  readonly size = input.required<number>();
  readonly totalItems = input.required<number>();
  readonly totalPages = input.required<number>();

  protected readonly btn =
    'inline-flex h-7 min-w-7 items-center justify-center rounded-md border border-transparent px-1.5 text-xs tabular-nums text-fg-muted transition-colors duration-150 hover:border-line hover:bg-elevated hover:text-fg disabled:pointer-events-none disabled:opacity-40';

  protected readonly slots = computed(() => pageSlots(this.page(), this.totalPages()));
  protected readonly from = computed(() => formatInteger(this.page() * this.size() + 1));
  protected readonly to = computed(() =>
    formatInteger(Math.min((this.page() + 1) * this.size(), this.totalItems())),
  );
  protected readonly total = computed(() => formatInteger(this.totalItems()));

  go(page: number): void {
    if (page < 0 || page >= this.totalPages() || page === this.page()) return;
    this.page.set(page);
  }
}
