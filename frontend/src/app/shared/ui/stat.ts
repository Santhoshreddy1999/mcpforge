import { Component, input } from '@angular/core';
import type { Tone } from '../../core/util/status';
import { SparklineComponent } from '../charts/small-charts';
import type { ChartTone } from '../charts/chart-utils';
import { IconComponent } from './icon/icon';
import type { IconName } from './icon/icons';

const ICON_TONE: Record<Tone, string> = {
  neutral: 'text-fg-muted',
  accent: 'text-accent-text',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  info: 'text-info',
};

/** KPI tile: label, headline value, supporting line and an optional sparkline. */
@Component({
  selector: 'mf-stat',
  imports: [IconComponent, SparklineComponent],
  host: { class: 'mf-card relative flex min-w-0 flex-col gap-3 overflow-hidden p-4' },
  template: `
    <div class="flex items-center justify-between gap-2">
      <p class="truncate text-xs font-medium text-fg-muted">{{ label() }}</p>
      @if (icon(); as name) {
        <mf-icon [name]="name" class="size-4" [class]="iconTone()" />
      }
    </div>
    <div class="flex items-end justify-between gap-3">
      <div class="min-w-0">
        <p
          class="truncate text-2xl font-semibold tracking-tight text-fg tabular-nums"
          data-testid="stat-value"
        >
          {{ value() }}
        </p>
        @if (hint()) {
          <p class="mt-1 truncate text-xs text-fg-subtle">{{ hint() }}</p>
        }
      </div>
      @if (trend().length > 1) {
        <mf-sparkline class="h-9 w-24 shrink-0" [values]="trend()" [tone]="trendTone()" />
      }
    </div>
    <ng-content />
  `,
})
export class StatComponent {
  readonly label = input.required<string>();
  readonly value = input.required<string>();
  readonly hint = input<string | null>(null);
  readonly icon = input<IconName | null>(null);
  readonly tone = input<Tone>('neutral');
  readonly trend = input<number[]>([]);
  readonly trendTone = input<ChartTone>('accent');

  protected iconTone(): string {
    return ICON_TONE[this.tone()];
  }
}
