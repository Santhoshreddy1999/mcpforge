import { Component, computed, input, signal } from '@angular/core';
import { formatCompact, formatPercent } from '../../core/util/format';
import { TONE_COLOR, areaPath, linePath, niceScale, type ChartTone } from './chart-utils';

@Component({
  selector: 'mf-sparkline',
  host: { class: 'block', 'aria-hidden': 'true' },
  template: `
    <svg class="block size-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
      @if (fill()) {
        <path [attr.d]="geometry().area" [style.fill]="color()" fill-opacity="0.14" />
      }
      <path
        [attr.d]="geometry().line"
        fill="none"
        [style.stroke]="color()"
        stroke-width="1.5"
        vector-effect="non-scaling-stroke"
        stroke-linejoin="round"
      />
    </svg>
  `,
})
export class SparklineComponent {
  readonly values = input.required<number[]>();
  readonly tone = input<ChartTone>('accent');
  readonly fill = input(true);

  protected readonly color = computed(() => TONE_COLOR[this.tone()]);
  protected readonly geometry = computed(() => {
    const values = this.values();
    const max = Math.max(...values, 0) || 1;
    const pts: [number, number][] = values.map((v, i) => [
      values.length > 1 ? (i / (values.length - 1)) * 100 : 50,
      96 - (v / max) * 88,
    ]);
    return { line: linePath(pts), area: areaPath(pts, 100) };
  });
}

export interface BarDatum {
  label: string;
  value: number;
  tone?: ChartTone;
  hint?: string;
}

/** Vertical column chart with hover tooltips; horizontal mode renders a ranked bar list. */
@Component({
  selector: 'mf-bar-chart',
  host: { class: 'block min-w-0' },
  template: `
    @if (orientation() === 'horizontal') {
      <ul class="space-y-2.5" role="list" [attr.aria-label]="ariaLabel()">
        @for (bar of data(); track bar.label) {
          <li class="text-xs">
            <div class="mb-1 flex items-center justify-between gap-3">
              <span class="truncate font-mono text-fg-muted">{{ bar.label }}</span>
              <span class="shrink-0 tabular-nums text-fg">{{ formatValue()(bar.value) }}</span>
            </div>
            <div class="h-1.5 overflow-hidden rounded-full bg-elevated">
              <div
                class="h-full rounded-full transition-[width] duration-500"
                [style.width.%]="(bar.value / max()) * 100"
                [style.background]="tone(bar)"
              ></div>
            </div>
          </li>
        }
      </ul>
    } @else {
      <div
        class="relative flex items-end gap-1.5"
        [style.height.px]="height()"
        role="img"
        [attr.aria-label]="ariaLabel()"
      >
        @for (bar of data(); track bar.label; let i = $index) {
          <div
            class="group relative flex h-full min-w-0 flex-1 flex-col justify-end"
            (mouseenter)="hovered.set(i)"
            (mouseleave)="hovered.set(null)"
          >
            <div
              class="w-full rounded-t-[3px] transition-[height,opacity] duration-300"
              [style.height.%]="Math.max(bar.value > 0 ? 2 : 0, (bar.value / max()) * 100)"
              [style.background]="tone(bar)"
              [style.opacity]="hovered() === null || hovered() === i ? 0.9 : 0.45"
            ></div>
            @if (hovered() === i) {
              <div
                class="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 -translate-x-1/2 rounded-md border border-line bg-overlay px-2 py-1 text-xs whitespace-nowrap shadow-pop"
              >
                <span class="text-fg-muted">{{ bar.label }}</span>
                <span class="ml-2 font-medium tabular-nums text-fg">{{
                  formatValue()(bar.value)
                }}</span>
                @if (bar.hint) {
                  <span class="block text-2xs text-fg-subtle">{{ bar.hint }}</span>
                }
              </div>
            }
          </div>
        }
      </div>
      @if (showLabels()) {
        <div class="mt-1.5 flex gap-1.5 text-2xs text-fg-subtle" aria-hidden="true">
          @for (bar of data(); track bar.label) {
            <span class="min-w-0 flex-1 truncate text-center">{{ bar.label }}</span>
          }
        </div>
      }
    }
  `,
})
export class BarChartComponent {
  readonly data = input.required<BarDatum[]>();
  readonly orientation = input<'vertical' | 'horizontal'>('vertical');
  readonly height = input(140);
  readonly showLabels = input(true);
  readonly defaultTone = input<ChartTone>('accent');
  readonly ariaLabel = input('Bar chart');
  readonly formatValue = input<(value: number) => string>((v: number) => formatCompact(v));

  protected readonly Math = Math;
  protected readonly hovered = signal<number | null>(null);
  protected readonly max = computed(
    () => niceScale(Math.max(0, ...this.data().map((d) => d.value)), 4).max || 1,
  );

  protected tone(bar: BarDatum): string {
    return TONE_COLOR[bar.tone ?? this.defaultTone()];
  }
}

export interface DonutSegment {
  label: string;
  value: number;
  tone: ChartTone;
}

@Component({
  selector: 'mf-donut',
  host: { class: 'flex items-center gap-5' },
  template: `
    <div class="relative shrink-0" [style.width.px]="size()" [style.height.px]="size()">
      <svg
        class="size-full -rotate-90"
        viewBox="0 0 36 36"
        role="img"
        [attr.aria-label]="ariaLabel()"
      >
        <circle
          cx="18"
          cy="18"
          r="15.915"
          fill="none"
          class="stroke-elevated"
          [attr.stroke-width]="thickness()"
        />
        @for (seg of arcs(); track seg.label) {
          <circle
            cx="18"
            cy="18"
            r="15.915"
            fill="none"
            [style.stroke]="seg.color"
            [attr.stroke-width]="thickness()"
            [attr.stroke-dasharray]="seg.dash"
            [attr.stroke-dashoffset]="seg.offset"
            stroke-linecap="butt"
          />
        }
      </svg>
      <div class="absolute inset-0 grid place-items-center text-center">
        <div>
          <p class="text-base font-semibold tabular-nums text-fg">{{ centerValue() ?? total() }}</p>
          @if (centerLabel()) {
            <p class="text-2xs text-fg-subtle">{{ centerLabel() }}</p>
          }
        </div>
      </div>
    </div>
    @if (legend()) {
      <ul class="min-w-0 space-y-1.5 text-xs">
        @for (seg of arcs(); track seg.label) {
          <li class="flex items-center gap-2">
            <span class="size-2 shrink-0 rounded-full" [style.background]="seg.color"></span>
            <span class="truncate text-fg-muted">{{ seg.label }}</span>
            <span class="ml-auto pl-3 tabular-nums text-fg">{{ seg.value }}</span>
            <span class="w-10 text-right tabular-nums text-fg-subtle">{{ seg.percent }}</span>
          </li>
        }
      </ul>
    }
  `,
})
export class DonutComponent {
  readonly segments = input.required<DonutSegment[]>();
  readonly size = input(112);
  readonly thickness = input(3.6);
  readonly legend = input(true);
  readonly centerValue = input<string | null>(null);
  readonly centerLabel = input<string | null>(null);
  readonly ariaLabel = input('Distribution');

  protected readonly total = computed(() => this.segments().reduce((sum, s) => sum + s.value, 0));
  protected readonly arcs = computed(() => {
    const total = this.total() || 1;
    let acc = 0;
    return this.segments().map((s) => {
      const pct = (s.value / total) * 100;
      const arc = {
        label: s.label,
        value: s.value,
        color: TONE_COLOR[s.tone],
        dash: `${pct} ${100 - pct}`,
        offset: -acc,
        percent: formatPercent(s.value / total, 0),
      };
      acc += pct;
      return arc;
    });
  });
}
