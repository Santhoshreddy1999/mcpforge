import { Component, computed, input, signal } from '@angular/core';
import { formatCompact } from '../../core/util/format';
import { TONE_COLOR, areaPath, linePath, niceScale, type ChartTone } from './chart-utils';

export interface ChartPoint {
  t: string;
  v: number;
}

export interface ChartSeries {
  name: string;
  tone: ChartTone;
  points: ChartPoint[];
  /** Draw as a line only (no area fill). */
  line?: boolean;
}

const MONTH_DAY = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
const HOUR_MINUTE = new Intl.DateTimeFormat('en', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const FULL = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/**
 * Responsive time-series chart. Geometry lives in a stretched 100×100 SVG; labels, dots and
 * the tooltip are HTML positioned in percentages so text never distorts.
 */
@Component({
  selector: 'mf-area-chart',
  host: { class: 'block min-w-0' },
  template: `
    @if (legend() && series().length > 1) {
      <ul class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-muted">
        @for (s of series(); track s.name) {
          <li class="flex items-center gap-1.5">
            <span class="size-2 rounded-full" [style.background]="color(s.tone)"></span>{{ s.name }}
          </li>
        }
      </ul>
    }
    <div class="relative flex" [style.height.px]="height()">
      <div
        class="relative w-10 shrink-0 text-right text-2xs tabular-nums text-fg-subtle"
        aria-hidden="true"
      >
        @for (tick of scale().ticks; track tick) {
          <span
            class="absolute right-2 -translate-y-1/2"
            [style.top.%]="100 - (tick / scale().max) * 100"
            >{{ formatValue()(tick) }}</span
          >
        }
      </div>
      <div
        class="relative min-w-0 flex-1"
        role="img"
        [attr.aria-label]="ariaLabel()"
        (mousemove)="onMove($event)"
        (mouseleave)="hover.set(null)"
      >
        <svg
          class="absolute inset-0 size-full overflow-visible"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          @for (tick of scale().ticks; track tick) {
            <line
              x1="0"
              x2="100"
              [attr.y1]="100 - (tick / scale().max) * 100"
              [attr.y2]="100 - (tick / scale().max) * 100"
              class="stroke-line"
              vector-effect="non-scaling-stroke"
              stroke-dasharray="2 3"
            />
          }
          @for (s of paths(); track s.name) {
            @if (!s.line) {
              <path [attr.d]="s.area" [style.fill]="s.color" fill-opacity="0.12" />
            }
            <path
              [attr.d]="s.path"
              fill="none"
              [style.stroke]="s.color"
              stroke-width="1.75"
              vector-effect="non-scaling-stroke"
              stroke-linejoin="round"
            />
          }
        </svg>
        @if (hover(); as h) {
          <div
            class="pointer-events-none absolute inset-y-0 w-px bg-line-strong"
            [style.left.%]="h.x"
          ></div>
          @for (dot of h.dots; track dot.name) {
            <span
              class="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface"
              [style.left.%]="h.x"
              [style.top.%]="dot.y"
              [style.background]="dot.color"
            ></span>
          }
          <div
            class="pointer-events-none absolute top-1 z-10 min-w-36 rounded-md border border-line bg-overlay px-2.5 py-2 text-xs shadow-pop"
            [style.left.%]="h.x"
            [class.-translate-x-full]="h.x > 60"
            [class.-ml-2]="h.x > 60"
            [class.ml-2]="h.x <= 60"
          >
            <p class="mb-1 text-2xs text-fg-subtle">{{ h.label }}</p>
            @for (dot of h.dots; track dot.name) {
              <p class="flex items-center justify-between gap-4">
                <span class="flex items-center gap-1.5 text-fg-muted"
                  ><span class="size-1.5 rounded-full" [style.background]="dot.color"></span
                  >{{ dot.name }}</span
                >
                <span class="font-medium tabular-nums text-fg">{{ formatValue()(dot.value) }}</span>
              </p>
            }
          </div>
        }
        @if (empty()) {
          <div class="absolute inset-0 grid place-items-center text-xs text-fg-subtle">
            No data in this range yet
          </div>
        }
      </div>
    </div>
    <div class="relative mt-1.5 ml-10 h-4 text-2xs tabular-nums text-fg-subtle" aria-hidden="true">
      @for (label of xLabels(); track label.x) {
        <span class="absolute -translate-x-1/2 whitespace-nowrap" [style.left.%]="label.x">{{
          label.text
        }}</span>
      }
    </div>
  `,
})
export class AreaChartComponent {
  readonly series = input.required<ChartSeries[]>();
  readonly height = input(220);
  readonly legend = input(true);
  readonly ariaLabel = input('Time series chart');
  readonly formatValue = input<(value: number) => string>((v: number) => formatCompact(v));

  protected readonly hover = signal<{
    x: number;
    label: string;
    dots: { name: string; value: number; y: number; color: string }[];
  } | null>(null);

  private readonly timeline = computed(() => {
    const longest = this.series().reduce<ChartPoint[]>(
      (acc, s) => (s.points.length > acc.length ? s.points : acc),
      [],
    );
    return longest.map((p) => p.t);
  });

  protected readonly empty = computed(() =>
    this.series().every((s) => s.points.length === 0 || s.points.every((p) => !p.v)),
  );

  protected readonly scale = computed(() => {
    const max = Math.max(0, ...this.series().flatMap((s) => s.points.map((p) => p.v)));
    return niceScale(max);
  });

  protected readonly paths = computed(() => {
    const count = this.timeline().length;
    const max = this.scale().max;
    return this.series().map((s) => {
      const pts: [number, number][] = s.points.map((p, i) => [
        count > 1 ? (i / (count - 1)) * 100 : 50,
        100 - (p.v / max) * 100,
      ]);
      return {
        name: s.name,
        color: TONE_COLOR[s.tone],
        line: !!s.line,
        path: linePath(pts),
        area: areaPath(pts),
      };
    });
  });

  protected readonly xLabels = computed(() => {
    const times = this.timeline();
    if (times.length < 2) return [];
    const spanMs = Date.parse(times[times.length - 1]) - Date.parse(times[0]);
    const fmt = spanMs <= 36 * 3600 * 1000 ? HOUR_MINUTE : MONTH_DAY;
    const wanted = Math.min(6, times.length);
    const labels: { x: number; text: string }[] = [];
    for (let i = 0; i < wanted; i++) {
      const index = Math.round((i / (wanted - 1)) * (times.length - 1));
      const date = new Date(times[index]);
      labels.push({
        x: (index / (times.length - 1)) * 100,
        text: Number.isNaN(date.getTime()) ? '' : fmt.format(date),
      });
    }
    return labels.filter((l, i) =>
      i === 0 || i === labels.length - 1 ? true : l.x > 6 && l.x < 94,
    );
  });

  protected color(tone: ChartTone): string {
    return TONE_COLOR[tone];
  }

  protected onMove(event: MouseEvent): void {
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    const count = this.timeline().length;
    if (!count || rect.width === 0) return;
    const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const index = Math.round(fraction * (count - 1));
    const max = this.scale().max;
    const time = this.timeline()[index];
    const date = new Date(time);
    this.hover.set({
      x: count > 1 ? (index / (count - 1)) * 100 : 50,
      label: Number.isNaN(date.getTime()) ? time : FULL.format(date),
      dots: this.series()
        .filter((s) => s.points[index] !== undefined)
        .map((s) => ({
          name: s.name,
          value: s.points[index].v,
          y: 100 - (s.points[index].v / max) * 100,
          color: TONE_COLOR[s.tone],
        })),
    });
  }
}
