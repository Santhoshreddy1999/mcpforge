import { Component, computed, input } from '@angular/core';
import { IconComponent } from './icon/icon';
import type { IconName } from './icon/icons';
import { SpinnerComponent } from './spinner';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

const BASE =
  'relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium ' +
  'transition-[background-color,border-color,color,box-shadow,opacity] duration-150 ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50';

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-accent text-accent-fg hover:bg-accent-hover ' +
    'shadow-[inset_0_1px_0_rgb(255_255_255/0.12),0_1px_2px_rgb(0_0_0/0.3)]',
  secondary:
    'border border-line bg-elevated text-fg shadow-soft hover:border-line-strong hover:bg-line/60',
  outline: 'border border-line bg-transparent text-fg hover:border-line-strong hover:bg-elevated',
  ghost: 'text-fg-muted hover:bg-elevated hover:text-fg',
  danger: 'bg-rose-600 text-white shadow-soft hover:bg-rose-500',
};

const SIZES: Record<ButtonSize, string> = {
  xs: 'h-7 px-2 text-xs gap-1.5',
  sm: 'h-8 px-3 text-[13px]',
  md: 'h-9 px-3.5 text-[13px]',
  lg: 'h-10 px-4 text-sm',
};

/** Native `<button>`/`<a>` with design-system styling; keeps all native semantics. */
@Component({
  selector: 'button[mfButton], a[mfButton]',
  imports: [IconComponent, SpinnerComponent],
  host: {
    '[class]': 'classes()',
    '[attr.aria-busy]': 'loading() || null',
  },
  template: `
    @if (loading()) {
      <mf-spinner class="size-3.5" />
    } @else if (icon(); as name) {
      <mf-icon [name]="name" class="size-4 -ml-0.5" />
    }
    <ng-content />
    @if (iconRight(); as name) {
      <mf-icon [name]="name" class="size-4 -mr-0.5" />
    }
  `,
})
export class ButtonComponent {
  readonly variant = input<ButtonVariant>('secondary');
  readonly size = input<ButtonSize>('md');
  readonly loading = input(false);
  readonly block = input(false);
  readonly icon = input<IconName | null>(null);
  readonly iconRight = input<IconName | null>(null);

  protected readonly classes = computed(() =>
    [
      BASE,
      VARIANTS[this.variant()],
      SIZES[this.size()],
      this.block() ? 'w-full' : '',
      this.loading() ? 'pointer-events-none' : '',
    ]
      .filter(Boolean)
      .join(' '),
  );
}
