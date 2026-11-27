import { Component, computed, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProjectContextService } from '../core/context/project-context.service';
import { IconComponent } from '../shared/ui/icon/icon';
import { KbdComponent } from '../shared/ui/misc';
import { NAV_ITEMS, PROJECT_QUERY_LINKS, type NavItem } from './nav';

@Component({
  selector: 'mf-sidebar',
  imports: [RouterLink, IconComponent, KbdComponent],
  host: { class: 'flex h-full flex-col' },
  template: `
    <div class="flex h-14 shrink-0 items-center gap-2.5 px-4">
      <a
        routerLink="/overview"
        class="flex items-center gap-2.5 rounded-md"
        (click)="navigate.emit()"
      >
        <span
          class="relative grid size-7 place-items-center rounded-lg bg-gradient-to-br from-violet-500 to-indigo-600 text-white shadow-[0_0_0_1px_rgb(255_255_255/0.12)_inset,0_6px_16px_-6px_rgb(124_108_242/0.8)]"
        >
          <mf-icon name="anvil" class="size-4" [strokeWidth]="2" />
        </span>
        <span class="text-[15px] font-semibold tracking-tight text-fg">MCPForge</span>
      </a>
    </div>

    <nav class="min-h-0 flex-1 overflow-y-auto px-3 py-2" aria-label="Main">
      <ul class="space-y-0.5">
        @for (entry of entries(); track entry.item.link) {
          @let item = entry.item;
          @let active = item.match(url());
          <li>
            <a
              [routerLink]="entry.link"
              [queryParams]="entry.query"
              [attr.aria-current]="active ? 'page' : null"
              class="group relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors duration-150"
              [class]="
                active ? 'bg-elevated text-fg' : 'text-fg-muted hover:bg-elevated/60 hover:text-fg'
              "
              (click)="navigate.emit()"
            >
              @if (active) {
                <span
                  class="absolute top-1.5 bottom-1.5 -left-3 w-0.5 rounded-r-full bg-accent"
                ></span>
              }
              <mf-icon
                [name]="item.icon"
                class="size-4 shrink-0"
                [class]="active ? 'text-accent-text' : 'text-fg-subtle group-hover:text-fg-muted'"
              />
              <span class="truncate">{{ item.label }}</span>
            </a>
          </li>
        }
      </ul>
    </nav>

    <div class="shrink-0 border-t border-line p-3">
      <button
        type="button"
        class="flex w-full items-center gap-2.5 rounded-md border border-line bg-surface px-2.5 py-2 text-left text-xs text-fg-muted transition-colors hover:border-line-strong hover:text-fg"
        (click)="openPalette.emit()"
      >
        <mf-icon name="command" class="size-3.5" />
        <span class="flex-1">Quick actions</span>
        <mf-kbd>{{ shortcut }}</mf-kbd>
      </button>
      <p class="mt-3 px-1 text-2xs leading-relaxed text-fg-subtle">
        MCP lets AI clients call your tools. Build a server here, test it in the Playground, then
        deploy.
      </p>
    </div>
  `,
})
export class SidebarComponent {
  readonly url = input.required<string>();
  readonly navigate = output<void>();
  readonly openPalette = output<void>();

  private readonly projects = inject(ProjectContextService);
  protected readonly shortcut =
    typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
      ? '⌘K'
      : 'Ctrl K';

  protected readonly entries = computed(() => {
    const id = this.projects.projectId();
    return NAV_ITEMS.map((item: NavItem) => ({
      item,
      link: item.link === '/builder' && id ? ['/projects', id, 'builder', 'overview'] : [item.link],
      query: id && PROJECT_QUERY_LINKS.has(item.link) ? { project: id } : null,
    }));
  });
}
