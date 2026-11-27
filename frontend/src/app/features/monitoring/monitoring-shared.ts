import { Component, computed, input } from '@angular/core';
import type { ExecutionStatus, MonitoringTotals, Range, SeriesPoint } from '../../core/models/api';
import {
  formatCompact,
  formatDuration,
  formatInteger,
  formatPercent,
} from '../../core/util/format';
import type { Tone } from '../../core/util/status';
import type { ChartSeries } from '../../shared/charts/area-chart';
import { StatComponent } from '../../shared/ui/stat';
import type { SegmentOption } from '../../shared/ui/tabs';
import { environment } from '../../../environments/environment';

export const RANGE_OPTIONS: SegmentOption<Range>[] = [
  { value: '1h', label: '1h' },
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
];

export const RANGE_LABEL: Record<Range, string> = {
  '1h': 'last hour',
  '24h': 'last 24 hours',
  '7d': 'last 7 days',
  '30d': 'last 30 days',
};

export function parseRange(value: string | null | undefined): Range {
  return value === '1h' || value === '7d' || value === '30d' ? value : '24h';
}

export function executionSeries(points: SeriesPoint[]): ChartSeries[] {
  return [
    {
      name: 'Executions',
      tone: 'accent',
      points: points.map((p) => ({ t: p.bucket, v: p.executions })),
    },
    {
      name: 'Errors',
      tone: 'danger',
      points: points.map((p) => ({ t: p.bucket, v: p.errors })),
      line: true,
    },
  ];
}

export function latencySeries(points: SeriesPoint[]): ChartSeries[] {
  return [
    {
      name: 'Avg latency',
      tone: 'info',
      points: points.map((p) => ({ t: p.bucket, v: p.avgDurationMs })),
      line: true,
    },
  ];
}

export function errorRateTone(rate: number | null | undefined): Tone {
  const r = rate ?? 0;
  return r > 0.05 ? 'danger' : r > 0.01 ? 'warning' : 'success';
}

export function executionStatusView(status: ExecutionStatus): { label: string; tone: Tone } {
  switch (status) {
    case 'SUCCESS':
      return { label: 'Success', tone: 'success' };
    case 'ERROR':
      return { label: 'Error', tone: 'danger' };
    case 'DENIED':
      return { label: 'Denied', tone: 'warning' };
    case 'TIMEOUT':
      return { label: 'Timeout', tone: 'warning' };
  }
}

export const MONITORING_LINKS = {
  grafana: environment.grafanaUrl,
  prometheus: environment.prometheusUrl,
};

/** The five headline numbers of a monitoring range. */
@Component({
  selector: 'mf-monitoring-kpis',
  imports: [StatComponent],
  host: { class: 'grid gap-3 sm:grid-cols-2 lg:grid-cols-5' },
  template: `
    @let t = totals();
    <mf-stat
      data-testid="kpi-executions"
      label="Executions"
      icon="zap"
      tone="accent"
      [value]="compact(t.executions)"
      [hint]="int(t.errors) + ' failed'"
      [trend]="executionTrend()"
    />
    <mf-stat
      data-testid="kpi-error-rate"
      label="Error rate"
      icon="circle-alert"
      [tone]="rateTone()"
      [value]="percent(t.errorRate)"
      [trend]="errorTrend()"
      trendTone="danger"
    />
    <mf-stat
      label="Avg latency"
      icon="timer"
      [value]="duration(t.avgDurationMs)"
      [trend]="latencyTrend()"
      trendTone="info"
    />
    <mf-stat
      label="p95 latency"
      icon="gauge"
      [value]="duration(t.p95DurationMs)"
      hint="95% of calls were faster"
    />
    <mf-stat
      label="Auth failures"
      icon="shield-alert"
      [tone]="t.authFailures > 0 ? 'warning' : 'neutral'"
      [value]="int(t.authFailures)"
      hint="Rejected credentials"
    />
  `,
})
export class MonitoringKpisComponent {
  readonly totals = input.required<MonitoringTotals>();
  readonly series = input<SeriesPoint[]>([]);

  protected readonly executionTrend = computed(() => this.series().map((p) => p.executions));
  protected readonly errorTrend = computed(() => this.series().map((p) => p.errors));
  protected readonly latencyTrend = computed(() => this.series().map((p) => p.avgDurationMs));
  protected readonly rateTone = computed(() => errorRateTone(this.totals().errorRate));
  protected readonly compact = formatCompact;
  protected readonly int = formatInteger;
  protected readonly percent = (r: number) => formatPercent(r);
  protected readonly duration = formatDuration;
}
