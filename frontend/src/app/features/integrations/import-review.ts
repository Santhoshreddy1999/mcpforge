import { Component, computed, input, linkedSignal } from '@angular/core';
import type { ImportPreview } from '../../core/models/api';
import type { HandlerSpec, ResourceSpec, ToolSpec } from '../../core/models/manifest';
import { operationView } from '../../core/util/status';
import { BadgeComponent } from '../../shared/ui/badge';
import { CalloutComponent } from '../../shared/ui/card';
import { CheckboxComponent } from '../../shared/ui/form/checkbox';

export interface ImportSelection {
  tools: ToolSpec[];
  resources: ResourceSpec[];
}

export function handlerSummary(handler: HandlerSpec): string {
  switch (handler.type) {
    case 'http':
      return `${handler.method ?? 'GET'} ${handler.path ?? '/'}`;
    case 'sql':
      return handler.statement.replace(/\s+/g, ' ').trim();
    case 'mongo':
      return `${handler.collection}.${handler.operation ?? 'find'}`;
    case 'redis':
      return `${(handler.command ?? 'get').toUpperCase()} ${handler.key ?? ''}`.trim();
    case 'filesystem':
      return `${handler.operation ?? 'read'} ${handler.path ?? ''}`.trim();
    case 'llm':
      return handler.prompt.replace(/\s+/g, ' ').trim();
    case 'static':
      return 'Static value';
    case 'code':
      return `Custom ${handler.language} code`;
  }
}

/** Checklist over the tools and resources an import or introspection proposes. */
@Component({
  selector: 'mf-import-review',
  imports: [BadgeComponent, CalloutComponent, CheckboxComponent],
  template: `
    @let p = preview();
    @if (p.warnings.length) {
      <mf-callout
        tone="warning"
        [title]="p.warnings.length === 1 ? '1 warning' : p.warnings.length + ' warnings'"
        class="mb-4"
      >
        <ul class="list-disc space-y-0.5 pl-4">
          @for (w of p.warnings; track $index) {
            <li>{{ w }}</li>
          }
        </ul>
      </mf-callout>
    }

    <section class="mb-5" data-testid="import-tools">
      <div class="mb-2 flex items-center justify-between gap-3">
        <h3 class="mf-section-title">
          Tools
          <span class="font-normal text-fg-subtle"
            >· {{ selectedTools().size }} of {{ p.tools.length }} selected</span
          >
        </h3>
        @if (p.tools.length > 1) {
          <mf-checkbox
            [checked]="selectedTools().size === p.tools.length"
            [indeterminate]="selectedTools().size > 0 && selectedTools().size < p.tools.length"
            (checkedChange)="toggleAllTools($event)"
            >Select all</mf-checkbox
          >
        }
      </div>
      @if (p.tools.length) {
        <ul class="max-h-80 divide-y divide-line overflow-y-auto rounded-lg border border-line">
          @for (t of p.tools; track t.name) {
            <li class="flex items-start gap-3 px-3 py-2.5">
              <mf-checkbox
                class="mt-0.5"
                [ariaLabel]="'Import ' + t.name"
                [checked]="selectedTools().has(t.name)"
                (checkedChange)="toggleTool(t.name, $event)"
              />
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="font-mono text-[13px] font-medium text-fg">{{ t.name }}</span>
                  <mf-badge
                    [tone]="op(t.operation ?? 'read').tone"
                    [icon]="op(t.operation ?? 'read').icon"
                    >{{ op(t.operation ?? 'read').label }}</mf-badge
                  >
                  @if (existingNames().has(t.name)) {
                    <mf-badge tone="warning">name in use</mf-badge>
                  }
                </div>
                <p class="mt-0.5 line-clamp-2 text-xs text-fg-muted">{{ t.description }}</p>
                <p class="mt-1 truncate font-mono text-2xs text-fg-subtle">
                  {{ summary(t.handler) }}
                </p>
              </div>
            </li>
          }
        </ul>
      } @else {
        <p
          class="rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-fg-subtle"
        >
          No tools proposed.
        </p>
      }
    </section>

    @if (p.resources.length) {
      <section data-testid="import-resources">
        <h3 class="mf-section-title mb-2">
          Resources
          <span class="font-normal text-fg-subtle"
            >· {{ selectedResources().size }} of {{ p.resources.length }} selected</span
          >
        </h3>
        <ul class="max-h-60 divide-y divide-line overflow-y-auto rounded-lg border border-line">
          @for (r of p.resources; track r.uri) {
            <li class="flex items-start gap-3 px-3 py-2.5">
              <mf-checkbox
                class="mt-0.5"
                [ariaLabel]="'Import ' + r.name"
                [checked]="selectedResources().has(r.uri)"
                (checkedChange)="toggleResource(r.uri, $event)"
              />
              <div class="min-w-0 flex-1">
                <p class="font-mono text-[13px] text-fg">{{ r.uri }}</p>
                <p class="mt-0.5 line-clamp-1 text-xs text-fg-muted">
                  {{ r.description || r.name }}
                </p>
              </div>
            </li>
          }
        </ul>
      </section>
    }
  `,
})
export class ImportReviewComponent {
  readonly preview = input.required<ImportPreview>();
  /** Names of tools that already exist in the project. */
  readonly existingToolNames = input<string[]>([]);

  protected readonly op = operationView;
  protected readonly summary = handlerSummary;
  protected readonly existingNames = computed(() => new Set(this.existingToolNames()));
  protected readonly selectedTools = linkedSignal(() => {
    const taken = this.existingNames();
    return new Set(
      this.preview()
        .tools.filter((t) => !taken.has(t.name))
        .map((t) => t.name),
    );
  });
  protected readonly selectedResources = linkedSignal(
    () => new Set(this.preview().resources.map((r) => r.uri)),
  );

  readonly selection = computed<ImportSelection>(() => {
    const p = this.preview();
    return {
      tools: p.tools.filter((t) => this.selectedTools().has(t.name)),
      resources: p.resources.filter((r) => this.selectedResources().has(r.uri)),
    };
  });

  protected toggleTool(name: string, on: boolean): void {
    this.selectedTools.update((s) => toggled(s, name, on));
  }

  protected toggleResource(uri: string, on: boolean): void {
    this.selectedResources.update((s) => toggled(s, uri, on));
  }

  protected toggleAllTools(on: boolean): void {
    this.selectedTools.set(new Set(on ? this.preview().tools.map((t) => t.name) : []));
  }
}

function toggled(set: Set<string>, key: string, on: boolean): Set<string> {
  const next = new Set(set);
  if (on) next.add(key);
  else next.delete(key);
  return next;
}
