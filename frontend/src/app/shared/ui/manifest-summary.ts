import { Component, computed, input } from '@angular/core';
import { requiresApproval, type Manifest } from '../../core/models/manifest';
import { operationView } from '../../core/util/status';
import { BadgeComponent } from './badge';
import { IconComponent } from './icon/icon';

/**
 * Read-only review of what a manifest will create: tools with their operation class and
 * approval requirement, resources, prompts and integrations.
 */
@Component({
  selector: 'mf-manifest-summary',
  imports: [BadgeComponent, IconComponent],
  host: { class: 'block' },
  template: `
    @let m = manifest();
    <div class="grid gap-3 sm:grid-cols-4">
      @for (stat of stats(); track stat.label) {
        <div class="rounded-md border border-line bg-surface px-3 py-2.5">
          <p class="text-2xs text-fg-subtle">{{ stat.label }}</p>
          <p class="mt-0.5 text-lg font-semibold text-fg tabular-nums">{{ stat.value }}</p>
        </div>
      }
    </div>

    @if (approvalCount() > 0) {
      <p
        class="mt-3 flex items-start gap-2 rounded-md border border-warning/30 bg-warning/8 px-3 py-2 text-xs text-fg-muted"
      >
        <mf-icon name="shield-alert" class="mt-px size-3.5 shrink-0 text-warning" />
        <span>
          <strong class="font-medium text-fg"
            >{{ approvalCount() }}
            {{ approvalCount() === 1 ? 'tool changes' : 'tools change' }} data</strong
          >
          and will start as <em>pending approval</em>. A project admin must approve them before they
          are included in a generated server.
        </span>
      </p>
    }

    <h4 class="mf-overline mt-5 mb-2">Tools</h4>
    @if (m.tools?.length) {
      <ul
        class="divide-y divide-line overflow-hidden rounded-md border border-line"
        data-testid="draft-tools"
      >
        @for (tool of m.tools; track tool.name) {
          @let op = opView(tool.operation ?? 'read');
          <li class="flex flex-wrap items-start gap-x-3 gap-y-1 bg-surface px-3 py-2.5">
            <div class="min-w-0 flex-1 basis-60">
              <p class="font-mono text-[13px] text-fg">{{ tool.name }}</p>
              <p class="mt-0.5 line-clamp-2 text-xs text-fg-muted">{{ tool.description }}</p>
            </div>
            <div class="flex shrink-0 flex-wrap items-center gap-1.5">
              <mf-badge [tone]="op.tone" [icon]="op.icon">{{ op.label }}</mf-badge>
              <mf-badge tone="neutral" [mono]="true">{{ tool.handler.type }}</mf-badge>
              @if (needsApproval(tool.operation)) {
                <mf-badge tone="warning" icon="shield-alert" data-testid="requires-approval"
                  >Requires approval</mf-badge
                >
              }
            </div>
          </li>
        }
      </ul>
    } @else {
      <p class="text-xs text-fg-subtle">No tools.</p>
    }

    @if (m.resources?.length) {
      <h4 class="mf-overline mt-5 mb-2">Resources</h4>
      <ul class="divide-y divide-line overflow-hidden rounded-md border border-line">
        @for (r of m.resources; track r.uri) {
          <li class="bg-surface px-3 py-2">
            <p class="font-mono text-xs text-fg">{{ r.uri }}</p>
            @if (r.description) {
              <p class="mt-0.5 text-xs text-fg-muted">{{ r.description }}</p>
            }
          </li>
        }
      </ul>
    }

    @if (m.prompts?.length) {
      <h4 class="mf-overline mt-5 mb-2">Prompts</h4>
      <ul class="divide-y divide-line overflow-hidden rounded-md border border-line">
        @for (p of m.prompts; track p.name) {
          <li class="bg-surface px-3 py-2">
            <p class="font-mono text-xs text-fg">{{ p.name }}</p>
            @if (p.description) {
              <p class="mt-0.5 text-xs text-fg-muted">{{ p.description }}</p>
            }
          </li>
        }
      </ul>
    }

    @if (m.integrations?.length) {
      <h4 class="mf-overline mt-5 mb-2">Integrations</h4>
      <ul class="flex flex-wrap gap-2">
        @for (i of m.integrations; track i.id) {
          <li
            class="inline-flex items-center gap-2 rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs"
          >
            <mf-icon
              [name]="
                i.type === 'rest'
                  ? 'globe'
                  : i.type === 'llm'
                    ? 'brain'
                    : i.type === 'filesystem'
                      ? 'folder'
                      : 'database'
              "
              class="size-3.5 text-fg-subtle"
            />
            <span class="text-fg">{{ i.name }}</span>
            <span class="font-mono text-fg-subtle">{{ i.type }}</span>
            @if (isReadOnly(i)) {
              <mf-badge tone="success" icon="lock">read-only</mf-badge>
            }
          </li>
        }
      </ul>
    }
  `,
})
export class ManifestSummaryComponent {
  readonly manifest = input.required<Manifest>();

  protected readonly stats = computed(() => {
    const m = this.manifest();
    return [
      { label: 'Tools', value: m.tools?.length ?? 0 },
      { label: 'Resources', value: m.resources?.length ?? 0 },
      { label: 'Prompts', value: m.prompts?.length ?? 0 },
      { label: 'Integrations', value: m.integrations?.length ?? 0 },
    ];
  });

  protected readonly approvalCount = computed(
    () => (this.manifest().tools ?? []).filter((t) => requiresApproval(t.operation)).length,
  );

  protected opView = operationView;
  protected needsApproval = requiresApproval;

  protected isReadOnly(integration: NonNullable<Manifest['integrations']>[number]): boolean {
    if (integration.type === 'rest' || integration.type === 'llm') return false;
    return integration.readOnly !== false;
  }
}
