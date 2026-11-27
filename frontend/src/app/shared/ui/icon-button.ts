import { Component, computed, inject, input } from '@angular/core';
import { IconComponent } from './icon/icon';
import type { IconName } from './icon/icons';
import { SpinnerComponent } from './spinner';
import { TooltipDirective } from './tooltip';

export type IconButtonVariant = 'ghost' | 'secondary' | 'danger';

/** Square icon-only button. `label` is used for the accessible name and the tooltip. */
@Component({
  selector: 'button[mfIconButton], a[mfIconButton]',
  imports: [IconComponent, SpinnerComponent],
  hostDirectives: [
    {
      directive: TooltipDirective,
      inputs: ['mfTooltip: label', 'mfTooltipPosition: tooltipPosition'],
    },
  ],
  host: {
    '[class]': 'classes()',
    '[attr.aria-label]': 'tooltip.mfTooltip()',
    '[attr.aria-busy]': 'loading() || null',
  },
  template: `
    @if (loading()) {
      <mf-spinner class="size-3.5" />
    } @else {
      <mf-icon [name]="icon()" [class]="size() === 'xs' ? 'size-3.5' : 'size-4'" />
    }
  `,
})
export class IconButtonComponent {
  readonly icon = input.required<IconName>();
  readonly variant = input<IconButtonVariant>('ghost');
  readonly size = input<'xs' | 'sm' | 'md'>('sm');
  readonly loading = input(false);

  protected readonly tooltip = inject(TooltipDirective);

  protected readonly classes = computed(() => {
    const size = { xs: 'size-6', sm: 'size-8', md: 'size-9' }[this.size()];
    const variant = {
      ghost: 'text-fg-muted hover:bg-elevated hover:text-fg',
      secondary:
        'border border-line bg-elevated text-fg-muted hover:text-fg hover:border-line-strong',
      danger: 'text-fg-muted hover:bg-danger/10 hover:text-danger',
    }[this.variant()];
    return `inline-flex shrink-0 items-center justify-center rounded-md transition-colors duration-150 disabled:pointer-events-none disabled:opacity-40 ${size} ${variant}`;
  });
}
