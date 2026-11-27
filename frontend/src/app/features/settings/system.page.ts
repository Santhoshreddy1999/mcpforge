import { Component, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { SystemApi } from '../../core/api/system.api';
import type { SystemHealth } from '../../core/models/api';
import { BadgeComponent, StatusDotComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CardComponent } from '../../shared/ui/card';
import { SkeletonComponent } from '../../shared/ui/misc';
import { ErrorStateComponent } from '../../shared/ui/states';
import { MONITORING_LINKS } from '../monitoring/monitoring-shared';

type Component_ = keyof SystemHealth['components'];

const COMPONENTS: { key: Component_; label: string; description: string }[] = [
  {
    key: 'database',
    label: 'Database',
    description: 'PostgreSQL — projects, versions, audit log.',
  },
  { key: 'redis', label: 'Redis', description: 'Rate limits, sessions and caches.' },
  {
    key: 'generator',
    label: 'Generator',
    description: 'Validates manifests and renders server code.',
  },
  {
    key: 'runtime',
    label: 'Runtime',
    description: 'Runs sandbox servers and managed deployments.',
  },
];

/** Normalizes a component status from `/system/health` (a string or `{ status }`). */
export function componentStatus(value: unknown): {
  label: string;
  tone: 'success' | 'danger' | 'warning' | 'neutral';
  detail?: string;
} {
  const raw =
    typeof value === 'string'
      ? value
      : value && typeof value === 'object'
        ? (value as Record<string, unknown>)['status']
        : undefined;
  const detail =
    value && typeof value === 'object'
      ? ((value as Record<string, unknown>)['detail'] ??
        (value as Record<string, unknown>)['error'])
      : undefined;
  const status = typeof raw === 'string' ? raw.toUpperCase() : 'UNKNOWN';
  const tone =
    status === 'UP'
      ? 'success'
      : status === 'DOWN'
        ? 'danger'
        : status === 'DEGRADED'
          ? 'warning'
          : 'neutral';
  return {
    label: status === 'UNKNOWN' ? 'Unknown' : status.charAt(0) + status.slice(1).toLowerCase(),
    tone,
    detail: typeof detail === 'string' ? detail : undefined,
  };
}

@Component({
  selector: 'mf-system-settings',
  imports: [
    BadgeComponent,
    StatusDotComponent,
    ButtonComponent,
    CardComponent,
    SkeletonComponent,
    ErrorStateComponent,
  ],
  template: `
    <div class="space-y-4">
      <mf-card title="Platform health" icon="heart-pulse">
        <button
          cardActions
          mfButton
          size="xs"
          variant="ghost"
          icon="refresh-cw"
          type="button"
          [loading]="health.isLoading()"
          (click)="health.reload(); info.reload()"
        >
          Refresh
        </button>
        @if (health.error() && !health.hasValue()) {
          <mf-error-state
            [compact]="true"
            [error]="health.error()"
            title="The health endpoint didn’t answer"
            (retry)="health.reload()"
          />
        } @else if (!health.hasValue()) {
          <mf-skeleton class="h-32 w-full" />
        } @else {
          <p class="mb-4 flex items-center gap-2 text-[13px]" data-testid="system-status">
            <mf-status-dot
              [tone]="health.value().status === 'UP' ? 'success' : 'warning'"
              [pulse]="health.value().status !== 'UP'"
            />
            <span class="font-medium text-fg">{{
              health.value().status === 'UP'
                ? 'All systems operational'
                : 'Degraded — some features may not work'
            }}</span>
          </p>
          <ul class="grid gap-3 sm:grid-cols-2">
            @for (c of components(); track c.key) {
              <li class="rounded-lg border border-line p-3">
                <p class="flex items-center justify-between gap-2">
                  <span class="text-[13px] font-medium text-fg">{{ c.label }}</span>
                  <mf-badge [tone]="c.status.tone" [dot]="true">{{ c.status.label }}</mf-badge>
                </p>
                <p class="mt-1 text-xs text-fg-subtle">{{ c.status.detail || c.description }}</p>
              </li>
            }
          </ul>
        }
      </mf-card>

      <mf-card title="Versions & features" icon="info">
        @if (info.error() && !info.hasValue()) {
          <mf-error-state [compact]="true" [error]="info.error()" (retry)="info.reload()" />
        } @else if (!info.hasValue()) {
          <mf-skeleton class="h-32 w-full" />
        } @else {
          @let i = info.value();
          <dl class="grid gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2">
            <div>
              <dt class="text-xs text-fg-subtle">MCPForge</dt>
              <dd class="font-mono text-fg">{{ i.version }}</dd>
            </div>
            <div>
              <dt class="text-xs text-fg-subtle">Generator</dt>
              <dd class="text-fg">
                {{ i.generator.status }}{{ i.generator.version ? ' · ' + i.generator.version : '' }}
              </dd>
            </div>
            <div>
              <dt class="text-xs text-fg-subtle">Runtime</dt>
              <dd class="text-fg">
                {{ i.runtime.status
                }}{{ i.runtime.driver ? ' · ' + i.runtime.driver + ' driver' : '' }}
              </dd>
            </div>
            <div>
              <dt class="text-xs text-fg-subtle">Docker</dt>
              <dd class="text-fg">
                {{
                  i.runtime.docker
                    ? i.runtime.docker.available
                      ? 'Available' +
                        (i.runtime.docker.version ? ' · ' + i.runtime.docker.version : '')
                      : 'Not available — managed Docker deployments are off'
                    : 'Not used by this runtime'
                }}
              </dd>
            </div>
            <div>
              <dt class="text-xs text-fg-subtle">Self-service registration</dt>
              <dd class="text-fg">{{ i.features.registration ? 'Enabled' : 'Disabled' }}</dd>
            </div>
            <div>
              <dt class="text-xs text-fg-subtle">Private network targets</dt>
              <dd class="text-fg">
                {{
                  i.features.privateNetworks
                    ? 'Allowed for integrations and remote servers'
                    : 'Blocked by the SSRF guard'
                }}
              </dd>
            </div>
          </dl>
          <p class="mf-label mt-5">AI providers</p>
          <ul class="flex flex-wrap gap-2">
            @for (p of i.ai; track p.id) {
              <li>
                <mf-badge
                  [tone]="p.configured || p.id === 'offline' ? 'success' : 'neutral'"
                  [dot]="true"
                  >{{ p.name
                  }}{{
                    p.configured ? ' · ' + p.defaultModel : p.id === 'offline' ? '' : ' · no key'
                  }}</mf-badge
                >
              </li>
            }
          </ul>
          <p class="mt-2 text-xs text-fg-subtle">
            Provider keys (<code class="font-mono">OPENAI_API_KEY</code>,
            <code class="font-mono">ANTHROPIC_API_KEY</code>,
            <code class="font-mono">GOOGLE_API_KEY</code>) are set on the generator service. Without
            any, the offline provider uses deterministic templates.
          </p>
        }
      </mf-card>

      <mf-card title="Observability" icon="activity">
        <p class="text-[13px] text-fg-muted">
          Metrics are exported in Prometheus format at
          <code class="font-mono text-fg">/actuator/prometheus</code> and visualized by the bundled
          Grafana dashboards.
        </p>
        <div class="mt-3 flex flex-wrap gap-2">
          <a
            mfButton
            size="sm"
            icon="external-link"
            [href]="links.grafana"
            target="_blank"
            rel="noopener"
            >Open Grafana</a
          >
          <a
            mfButton
            size="sm"
            variant="ghost"
            icon="external-link"
            [href]="links.prometheus"
            target="_blank"
            rel="noopener"
            >Open Prometheus</a
          >
        </div>
      </mf-card>
    </div>
  `,
})
export class SystemSettingsPage {
  private readonly api = inject(SystemApi);

  protected readonly health = rxResource({ stream: () => this.api.health() });
  protected readonly info = rxResource({ stream: () => this.api.info() });
  protected readonly links = MONITORING_LINKS;
  protected readonly components = computed(() => {
    const value = this.health.hasValue() ? this.health.value().components : null;
    return COMPONENTS.map((c) => ({ ...c, status: componentStatus(value?.[c.key]) }));
  });
}
