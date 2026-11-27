import { Component, computed, input, output } from '@angular/core';
import { ApiError } from '../../core/api/api-error';
import { ButtonComponent } from './button';
import { IconComponent } from './icon/icon';
import type { IconName } from './icon/icons';

@Component({
  selector: 'mf-empty-state',
  imports: [IconComponent],
  host: { '[class]': "compact() ? 'block px-4 py-8' : 'block px-6 py-14'" },
  template: `
    <div class="mx-auto flex max-w-md flex-col items-center text-center">
      <div class="relative mb-4">
        <div class="absolute inset-0 -z-10 rounded-full bg-accent/20 blur-xl"></div>
        <span
          class="grid size-11 place-items-center rounded-xl border border-line bg-elevated text-accent-text shadow-soft"
        >
          <mf-icon [name]="icon()" class="size-5" />
        </span>
      </div>
      <h3 class="text-sm font-semibold text-fg">{{ title() }}</h3>
      @if (description()) {
        <p class="mt-1.5 text-[13px] leading-relaxed text-fg-muted">{{ description() }}</p>
      }
      <div class="mt-5 flex flex-wrap items-center justify-center gap-2 empty:hidden">
        <ng-content />
      </div>
    </div>
  `,
})
export class EmptyStateComponent {
  readonly icon = input<IconName>('box');
  readonly title = input.required<string>();
  readonly description = input<string | null>(null);
  readonly compact = input(false);
}

/** Renders a failed request: problem+json title/detail, field errors and a retry action. */
@Component({
  selector: 'mf-error-state',
  imports: [IconComponent, ButtonComponent],
  host: { '[class]': "compact() ? 'block px-4 py-6' : 'block px-6 py-12'", role: 'alert' },
  template: `
    <div class="mx-auto flex max-w-lg flex-col items-center text-center">
      <span
        class="mb-4 grid size-11 place-items-center rounded-xl border border-danger/25 bg-danger/10 text-danger"
      >
        <mf-icon [name]="icon()" class="size-5" />
      </span>
      <h3 class="text-sm font-semibold text-fg">{{ heading() }}</h3>
      <p class="mt-1.5 text-[13px] leading-relaxed text-fg-muted">{{ detail() }}</p>
      @if (fieldErrors().length) {
        <ul
          class="mt-3 w-full space-y-1 rounded-md border border-line bg-elevated/60 p-3 text-left text-xs"
        >
          @for (err of fieldErrors(); track $index) {
            <li>
              <code class="text-danger">{{ err.field }}</code>
              <span class="text-fg-muted">— {{ err.message }}</span>
            </li>
          }
        </ul>
      }
      @if (status()) {
        <p class="mt-3 font-mono text-2xs text-fg-subtle">
          HTTP {{ status() }}
          @if (code()) {
            · {{ code() }}
          }
        </p>
      }
      <div class="mt-5 flex flex-wrap items-center justify-center gap-2">
        @if (retryable()) {
          <button
            mfButton
            variant="secondary"
            size="sm"
            icon="refresh-cw"
            type="button"
            (click)="retry.emit()"
          >
            Try again
          </button>
        }
        <ng-content />
      </div>
    </div>
  `,
})
export class ErrorStateComponent {
  readonly error = input<unknown>(null);
  readonly title = input<string | null>(null);
  readonly compact = input(false);
  readonly retryable = input(true);
  readonly retry = output<void>();

  private readonly apiError = computed(() => {
    const error = this.error();
    return error instanceof ApiError ? error : null;
  });

  protected readonly icon = computed<IconName>(() => {
    const status = this.apiError()?.status;
    if (status === 0) return 'wifi-off';
    if (status === 403) return 'lock';
    if (status === 404) return 'scan-search';
    return 'triangle-alert';
  });

  protected readonly heading = computed(() => {
    if (this.title()) return this.title()!;
    const err = this.apiError();
    if (!err) return 'Something went wrong';
    if (err.status === 0) return 'Can’t reach the MCPForge API';
    if (err.status === 403) return 'You don’t have access to this';
    if (err.status === 404) return 'Not found';
    return err.problem.title || 'Request failed';
  });

  protected readonly detail = computed(() => {
    const err = this.apiError();
    if (err) return err.message;
    const error = this.error();
    return error instanceof Error
      ? error.message
      : 'An unexpected error occurred while loading this view.';
  });

  protected readonly status = computed(() => {
    const status = this.apiError()?.status ?? 0;
    return status > 0 ? status : null;
  });
  protected readonly code = computed(() => this.apiError()?.code ?? null);
  protected readonly fieldErrors = computed(() => this.apiError()?.fieldErrors ?? []);
}
