import { Component, computed, inject } from '@angular/core';
import { ToastService, type Toast, type ToastKind } from '../../core/notify/toast.service';
import { IconComponent } from './icon/icon';
import type { IconName } from './icon/icons';

const KIND: Record<ToastKind, { icon: IconName; color: string }> = {
  success: { icon: 'circle-check', color: 'text-success' },
  error: { icon: 'circle-alert', color: 'text-danger' },
  warning: { icon: 'triangle-alert', color: 'text-warning' },
  info: { icon: 'info', color: 'text-info' },
};

@Component({
  selector: 'mf-toast-host',
  imports: [IconComponent],
  host: {
    class:
      'pointer-events-none fixed inset-x-0 bottom-0 z-[1100] flex flex-col items-center gap-2 p-4 sm:items-end',
  },
  template: `
    <div class="sr-only" aria-live="polite" aria-atomic="false">
      @for (toast of polite(); track toast.id) {
        <p>{{ toast.title }}. {{ toast.message }}</p>
      }
    </div>
    <div class="sr-only" aria-live="assertive" aria-atomic="false">
      @for (toast of assertive(); track toast.id) {
        <p>{{ toast.title }}. {{ toast.message }}</p>
      }
    </div>
    @for (toast of toasts.toasts(); track toast.id) {
      <div
        class="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-lg border border-line bg-overlay p-3.5 shadow-pop animate-slide-up"
        [attr.data-kind]="toast.kind"
        data-testid="toast"
        (mouseenter)="toasts.pause(toast.id)"
        (mouseleave)="toasts.resume(toast.id)"
        (focusin)="toasts.pause(toast.id)"
        (focusout)="toasts.resume(toast.id)"
      >
        <mf-icon
          [name]="kind(toast).icon"
          class="mt-px size-4 shrink-0"
          [class]="kind(toast).color"
        />
        <div class="min-w-0 flex-1">
          <p class="text-[13px] font-medium text-fg">{{ toast.title }}</p>
          @if (toast.message) {
            <p class="mt-0.5 text-xs leading-relaxed break-words text-fg-muted">
              {{ toast.message }}
            </p>
          }
          @if (toast.action; as action) {
            <button
              type="button"
              class="mt-2 text-xs font-medium text-accent-text hover:underline"
              (click)="action.run(); toasts.dismiss(toast.id)"
            >
              {{ action.label }}
            </button>
          }
        </div>
        <button
          type="button"
          class="-mt-0.5 -mr-1 grid size-6 shrink-0 place-items-center rounded-sm text-fg-subtle hover:bg-elevated hover:text-fg"
          aria-label="Dismiss notification"
          (click)="toasts.dismiss(toast.id)"
        >
          <mf-icon name="x" class="size-3.5" />
        </button>
      </div>
    }
  `,
})
export class ToastHostComponent {
  protected readonly toasts = inject(ToastService);
  protected readonly polite = computed(() =>
    this.toasts.toasts().filter((t) => t.kind !== 'error'),
  );
  protected readonly assertive = computed(() =>
    this.toasts.toasts().filter((t) => t.kind === 'error'),
  );

  protected kind(toast: Toast) {
    return KIND[toast.kind];
  }
}
