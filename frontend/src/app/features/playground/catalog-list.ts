import { Component, computed, input, model, signal } from '@angular/core';
import type { Catalog } from '../../core/models/api';
import { BadgeComponent } from '../../shared/ui/badge';
import { InputComponent } from '../../shared/ui/form/input';
import { IconComponent } from '../../shared/ui/icon/icon';
import type { IconName } from '../../shared/ui/icon/icons';

export type CatalogKind = 'tool' | 'resource' | 'template' | 'prompt';

export interface CatalogSelection {
  kind: CatalogKind;
  key: string;
}

interface Entry {
  kind: CatalogKind;
  key: string;
  label: string;
  hint?: string;
  badges: { label: string; tone: 'warning' | 'danger' | 'info' | 'neutral' }[];
}

interface Section {
  kind: CatalogKind;
  title: string;
  icon: IconName;
  entries: Entry[];
}

function toolBadges(annotations: Record<string, unknown> | undefined): Entry['badges'] {
  if (!annotations) return [];
  const badges: Entry['badges'] = [];
  if (annotations['destructiveHint'] === true && annotations['readOnlyHint'] !== true)
    badges.push({ label: 'destructive', tone: 'danger' });
  else if (annotations['readOnlyHint'] === false) badges.push({ label: 'write', tone: 'warning' });
  if (annotations['openWorldHint'] === true) badges.push({ label: 'external', tone: 'neutral' });
  return badges;
}

/** Searchable list of everything the connected server exposes. */
@Component({
  selector: 'mf-catalog-list',
  imports: [BadgeComponent, InputComponent, IconComponent],
  host: { class: 'flex min-h-0 flex-col' },
  template: `
    <div class="border-b border-line p-2">
      <mf-input
        icon="search"
        ariaLabel="Filter catalog"
        placeholder="Filter…"
        [(value)]="query"
        [clearable]="true"
      />
    </div>
    <nav
      class="min-h-0 flex-1 overflow-y-auto py-1"
      aria-label="Server catalog"
      data-testid="catalog"
    >
      @for (section of sections(); track section.kind) {
        <h3
          class="flex items-center gap-1.5 px-3 pt-3 pb-1 text-2xs font-semibold tracking-wide text-fg-subtle uppercase"
        >
          <mf-icon [name]="section.icon" class="size-3" />
          {{ section.title }}
          <span class="font-normal tabular-nums">{{ section.entries.length }}</span>
        </h3>
        <ul>
          @for (e of section.entries; track e.key) {
            <li>
              <button
                type="button"
                class="flex w-full flex-col items-start gap-0.5 px-3 py-1.5 text-left transition-colors"
                [class]="isSelected(e) ? 'bg-accent/12' : 'hover:bg-elevated/70'"
                [attr.aria-current]="isSelected(e) || null"
                (click)="selected.set({ kind: e.kind, key: e.key })"
              >
                <span class="flex w-full items-center gap-1.5">
                  <span
                    class="min-w-0 flex-1 truncate font-mono text-[12.5px]"
                    [class]="isSelected(e) ? 'text-fg' : 'text-fg-muted'"
                    >{{ e.label }}</span
                  >
                  @for (b of e.badges; track b.label) {
                    <mf-badge [tone]="b.tone">{{ b.label }}</mf-badge>
                  }
                </span>
                @if (e.hint) {
                  <span class="line-clamp-1 text-2xs text-fg-subtle">{{ e.hint }}</span>
                }
              </button>
            </li>
          } @empty {
            <li class="px-3 py-1 text-2xs text-fg-subtle">{{ query() ? 'No matches' : 'None' }}</li>
          }
        </ul>
      }
    </nav>
  `,
})
export class CatalogListComponent {
  readonly catalog = input.required<Catalog>();
  readonly selected = model<CatalogSelection | null>(null);

  protected readonly query = signal('');
  protected readonly sections = computed<Section[]>(() => {
    const c = this.catalog();
    const q = this.query().trim().toLowerCase();
    const match = (...parts: (string | undefined)[]) =>
      !q || parts.some((p) => p?.toLowerCase().includes(q));
    const sections: Section[] = [
      {
        kind: 'tool',
        title: 'Tools',
        icon: 'wrench',
        entries: c.tools
          .filter((t) => match(t.name, t.title, t.description))
          .map((t) => ({
            kind: 'tool',
            key: t.name,
            label: t.name,
            hint: t.title || t.description,
            badges: toolBadges(t.annotations),
          })),
      },
      {
        kind: 'resource',
        title: 'Resources',
        icon: 'file-text',
        entries: c.resources
          .filter((r) => match(r.uri, r.name, r.description))
          .map((r) => ({
            kind: 'resource',
            key: r.uri,
            label: r.uri,
            hint: r.title || r.name,
            badges: [],
          })),
      },
      {
        kind: 'template',
        title: 'Resource templates',
        icon: 'braces',
        entries: c.resourceTemplates
          .filter((r) => match(r.uriTemplate, r.name, r.description))
          .map((r) => ({
            kind: 'template',
            key: r.uriTemplate,
            label: r.uriTemplate,
            hint: r.title || r.name,
            badges: [],
          })),
      },
      {
        kind: 'prompt',
        title: 'Prompts',
        icon: 'message-square',
        entries: c.prompts
          .filter((p) => match(p.name, p.title, p.description))
          .map((p) => ({
            kind: 'prompt',
            key: p.name,
            label: p.name,
            hint: p.title || p.description,
            badges: [],
          })),
      },
    ];
    return sections.filter((s) => s.entries.length || s.kind === 'tool' || !q);
  });

  protected isSelected(e: Entry): boolean {
    const s = this.selected();
    return !!s && s.kind === e.kind && s.key === e.key;
  }
}
