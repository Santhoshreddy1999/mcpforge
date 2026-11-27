export type ChartTone = 'accent' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export const TONE_COLOR: Record<ChartTone, string> = {
  accent: 'var(--mf-accent)',
  success: 'var(--mf-success)',
  warning: 'var(--mf-warning)',
  danger: 'var(--mf-danger)',
  info: 'var(--mf-info)',
  neutral: 'var(--mf-fg-subtle)',
};

/** "Nice" axis maximum and tick values for a 0-based scale. */
export function niceScale(max: number, ticks = 4): { max: number; ticks: number[] } {
  if (!Number.isFinite(max) || max <= 0)
    return { max: 1, ticks: [0, 0.25, 0.5, 0.75, 1].slice(0, ticks + 1) };
  const rough = max / ticks;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const residual = rough / magnitude;
  const step = (residual > 5 ? 10 : residual > 2 ? 5 : residual > 1 ? 2 : 1) * magnitude;
  const niceMax = Math.ceil(max / step) * step;
  const values: number[] = [];
  for (let v = 0; v <= niceMax + step / 2; v += step) values.push(Number(v.toFixed(10)));
  return { max: niceMax, ticks: values };
}

/** SVG path through points in a 0..100 × 0..100 viewBox using a monotone cubic curve. */
export function linePath(points: [number, number][]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M${points[0][0]},${points[0][1]}`;
  const tangents = monotoneTangents(points);
  let d = `M${fmt(points[0][0])},${fmt(points[0][1])}`;
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const dx = (x1 - x0) / 3;
    d += ` C${fmt(x0 + dx)},${fmt(y0 + tangents[i] * dx)} ${fmt(x1 - dx)},${fmt(y1 - tangents[i + 1] * dx)} ${fmt(x1)},${fmt(y1)}`;
  }
  return d;
}

export function areaPath(points: [number, number][], baseline = 100): string {
  if (points.length === 0) return '';
  const line = linePath(points);
  const first = points[0];
  const last = points[points.length - 1];
  return `${line} L${fmt(last[0])},${baseline} L${fmt(first[0])},${baseline} Z`;
}

function monotoneTangents(points: [number, number][]): number[] {
  const n = points.length;
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = points[i + 1][0] - points[i][0];
    slopes.push(dx === 0 ? 0 : (points[i + 1][1] - points[i][1]) / dx);
  }
  const tangents: number[] = [slopes[0]];
  for (let i = 1; i < n - 1; i++) {
    tangents.push(slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2);
  }
  tangents.push(slopes[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (slopes[i] === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
      continue;
    }
    const a = tangents[i] / slopes[i];
    const b = tangents[i + 1] / slopes[i];
    const h = Math.hypot(a, b);
    if (h > 3) {
      tangents[i] = (3 * a * slopes[i]) / h;
      tangents[i + 1] = (3 * b * slopes[i]) / h;
    }
  }
  return tangents;
}

function fmt(value: number): string {
  return Number.isFinite(value) ? (Math.round(value * 100) / 100).toString() : '0';
}
