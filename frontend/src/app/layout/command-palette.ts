import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { Overlay } from '@angular/cdk/overlay';
import {
  Component,
  ElementRef,
  Injectable,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { map, of, switchMap, timer } from 'rxjs';
import { ProjectsApi } from '../core/api/projects.api';
import { SessionService } from '../core/auth/session.service';
import { OrgContextService } from '../core/context/org-context.service';
import { ProjectContextService } from '../core/context/project-context.service';
import { ThemeService } from '../core/theme/theme.service';
import { IconComponent } from '../shared/ui/icon/icon';
import type { IconName } from '../shared/ui/icon/icons';
import { KbdComponent } from '../shared/ui/misc';
import { SpinnerComponent } from '../shared/ui/spinner';
import { NAV_ITEMS, PROJECT_QUERY_LINKS } from './nav';

interface Command {
  id: string;
  group: 'Projects' | 'Go to' | 'Actions';
  label: string;
  hint?: string;
  icon: IconName;
  keywords?: string;
  run: () => void;
}

@Component({
  selector: 'mf-command-palette',
  imports: [IconComponent, KbdComponent, SpinnerComponent],
  template: `
    <div
      class="overflow-hidden rounded-xl border border-line bg-overlay shadow-pop animate-scale-in"
      data-testid="command-palette"
    >
      <div class="flex items-center gap-2.5 border-b border-line px-4">
        <mf-icon name="search" class="size-4 text-fg-subtle" />
        <input
          #input
          class="h-12 min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-subtle"
          placeholder="Search projects, pages and actions…"
          role="combobox"
          aria-label="Command palette"
          aria-controls="mf-command-list"
          aria-expanded="true"
          aria-autocomplete="list"
          [attr.aria-activedescendant]="flat().length ? 'mf-cmd-' + active() : null"
          [value]="query()"
          (input)="onInput($event)"
          (keydown)="onKey($event)"
        />
        @if (projects.isLoading()) {
          <mf-spinner class="size-3.5 text-fg-subtle" />
        }
        <mf-kbd>Esc</mf-kbd>
      </div>
      <ul
        id="mf-command-list"
        role="listbox"
        class="max-h-[min(60vh,420px)] overflow-y-auto p-1.5"
        aria-label="Results"
      >
        @for (group of groups(); track group.name) {
          <li role="presentation" class="mf-overline px-2.5 pt-2.5 pb-1">{{ group.name }}</li>
          @for (cmd of group.items; track cmd.id) {
            @let index = indexOf(cmd);
            <li
              role="option"
              [id]="'mf-cmd-' + index"
              [attr.aria-selected]="index === active()"
              class="flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 text-[13px] transition-colors duration-100"
              [class]="index === active() ? 'bg-elevated text-fg' : 'text-fg-muted'"
              (mouseenter)="active.set(index)"
              (click)="run(cmd)"
            >
              <mf-icon
                [name]="cmd.icon"
                class="size-4 shrink-0"
                [class.text-accent-text]="index === active()"
              />
              <span class="min-w-0 flex-1 truncate">{{ cmd.label }}</span>
              @if (cmd.hint) {
                <span class="hidden truncate text-xs text-fg-subtle sm:inline">{{ cmd.hint }}</span>
              }
              @if (index === active()) {
                <mf-icon name="corner-down-left" class="size-3.5 text-fg-subtle" />
              }
            </li>
          }
        } @empty {
          <li class="px-3 py-10 text-center text-[13px] text-fg-subtle">
            No results for “{{ query() }}”.
          </li>
        }
      </ul>
      <div class="flex items-center gap-4 border-t border-line px-4 py-2 text-2xs text-fg-subtle">
        <span class="flex items-center gap-1"><mf-kbd>↑</mf-kbd><mf-kbd>↓</mf-kbd> navigate</span>
        <span class="flex items-center gap-1"><mf-kbd>↵</mf-kbd> open</span>
      </div>
    </div>
  `,
})
export class CommandPaletteComponent {
  private readonly ref = inject(DialogRef);
  private readonly router = inject(Router);
  private readonly api = inject(ProjectsApi);
  private readonly org = inject(OrgContextService);
  private readonly projectContext = inject(ProjectContextService);
  private readonly theme = inject(ThemeService);
  private readonly session = inject(SessionService);
  private readonly input = viewChild.required<ElementRef<HTMLInputElement>>('input');

  protected readonly query = signal('');
  protected readonly active = signal(0);

  protected readonly projects = rxResource({
    params: () => ({ q: this.query().trim(), organizationId: this.org.currentId() ?? undefined }),
    stream: ({ params }) =>
      timer(params.q ? 200 : 0).pipe(
        switchMap(() =>
          this.api.list({
            q: params.q || undefined,
            organizationId: params.organizationId,
            size: 6,
            sort: 'updatedAt,desc',
          }),
        ),
        map((page) => page.items),
      ),
    defaultValue: [],
  });

  private readonly staticCommands = computed<Command[]>(() => {
    const projectId = this.projectContext.projectId();
    const project = this.projectContext.current();
    const nav: Command[] = NAV_ITEMS.map((item) => ({
      id: `nav:${item.link}`,
      group: 'Go to',
      label: item.label,
      hint: item.description,
      icon: item.icon,
      keywords: (item.keywords ?? []).join(' '),
      run: () => {
        if (item.link === '/builder' && projectId)
          this.go(['/projects', projectId, 'builder', 'overview']);
        else
          this.go(
            [item.link],
            projectId && PROJECT_QUERY_LINKS.has(item.link) ? { project: projectId } : undefined,
          );
      },
    }));
    const actions: Command[] = [
      {
        id: 'act:new',
        group: 'Actions',
        label: 'Create project',
        hint: 'Guided wizard',
        icon: 'folder-plus',
        keywords: 'new wizard',
        run: () => this.go(['/projects/new']),
      },
      {
        id: 'act:template',
        group: 'Actions',
        label: 'Start from a template',
        icon: 'layers',
        keywords: 'new template',
        run: () => this.go(['/projects/new'], { mode: 'template' }),
      },
      {
        id: 'act:ai',
        group: 'Actions',
        label: 'Build a server with AI',
        icon: 'sparkles',
        keywords: 'new ai generate describe',
        run: () => this.go(['/projects/new'], { mode: 'ai' }),
      },
      {
        id: 'act:import',
        group: 'Actions',
        label: 'Import a manifest',
        hint: 'YAML or JSON',
        icon: 'upload',
        keywords: 'import yaml json',
        run: () => this.go(['/projects/new'], { mode: 'import' }),
      },
    ];
    if (projectId) {
      const name = project?.name ?? 'current project';
      actions.push(
        {
          id: 'act:tool',
          group: 'Actions',
          label: `Add a tool to ${name}`,
          icon: 'wrench',
          keywords: 'new tool',
          run: () => this.go(['/projects', projectId, 'builder', 'tools', 'new']),
        },
        {
          id: 'act:server',
          group: 'Actions',
          label: `Run ${name}`,
          hint: 'Server tab',
          icon: 'play',
          keywords: 'start server run',
          run: () => this.go(['/projects', projectId, 'builder', 'server']),
        },
        {
          id: 'act:manifest',
          group: 'Actions',
          label: `Edit manifest of ${name}`,
          icon: 'file-code',
          keywords: 'yaml json manifest',
          run: () => this.go(['/projects', projectId, 'builder', 'manifest']),
        },
      );
    }
    actions.push(
      {
        id: 'act:theme',
        group: 'Actions',
        label: this.theme.resolved() === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
        icon: this.theme.resolved() === 'dark' ? 'sun' : 'moon',
        keywords: 'theme appearance dark light',
        run: () => {
          this.theme.toggle();
          this.ref.close();
        },
      },
      {
        id: 'act:logout',
        group: 'Actions',
        label: 'Sign out',
        icon: 'log-out',
        keywords: 'logout',
        run: () => (this.ref.close(), this.session.logout()),
      },
    );
    return [...nav, ...actions];
  });

  protected readonly groups = computed(() => {
    const q = this.query().trim().toLowerCase();
    const projectCommands: Command[] = (this.projects.value() ?? []).map((p) => ({
      id: `project:${p.id}`,
      group: 'Projects',
      label: p.name,
      hint: `${p.toolCount} tools · ${p.language}`,
      icon: 'box',
      run: () => {
        this.projectContext.set(p.id);
        this.go(['/projects', p.id, 'builder', 'overview']);
      },
    }));
    const matches = (c: Command) =>
      !q || `${c.label} ${c.hint ?? ''} ${c.keywords ?? ''}`.toLowerCase().includes(q);
    const statics = this.staticCommands().filter(matches);
    const groups: { name: Command['group']; items: Command[] }[] = [
      { name: 'Projects', items: projectCommands.slice(0, q ? 6 : 4) },
      { name: 'Go to', items: statics.filter((c) => c.group === 'Go to') },
      { name: 'Actions', items: statics.filter((c) => c.group === 'Actions') },
    ];
    return groups.filter((g) => g.items.length > 0);
  });

  protected readonly flat = computed(() => this.groups().flatMap((g) => g.items));

  constructor() {
    afterNextRender(() => this.input().nativeElement.focus());
  }

  protected indexOf(cmd: Command): number {
    return this.flat().indexOf(cmd);
  }

  protected onInput(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
    this.active.set(0);
  }

  protected onKey(event: KeyboardEvent): void {
    const items = this.flat();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.active.set((this.active() + 1) % Math.max(1, items.length));
      this.scrollActive();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.active.set((this.active() - 1 + items.length) % Math.max(1, items.length));
      this.scrollActive();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const cmd = items[this.active()];
      if (cmd) this.run(cmd);
    }
  }

  protected run(cmd: Command): void {
    cmd.run();
  }

  private go(commands: unknown[], queryParams?: Record<string, string>): void {
    this.ref.close();
    void this.router.navigate(commands, { queryParams });
  }

  private scrollActive(): void {
    setTimeout(() =>
      document.getElementById(`mf-cmd-${this.active()}`)?.scrollIntoView({ block: 'nearest' }),
    );
  }
}

@Injectable({ providedIn: 'root' })
export class CommandPaletteService {
  private readonly dialog = inject(Dialog);
  private readonly overlay = inject(Overlay);
  private ref: DialogRef<unknown, CommandPaletteComponent> | null = null;

  open(): void {
    if (this.ref) return;
    this.ref = this.dialog.open(CommandPaletteComponent, {
      width: '640px',
      maxWidth: 'calc(100vw - 1.5rem)',
      panelClass: 'mf-dialog-pane',
      positionStrategy: this.overlay.position().global().centerHorizontally().top('12vh'),
      backdropClass: 'mf-backdrop',
      ariaLabel: 'Command palette',
      autoFocus: false,
      restoreFocus: true,
    });
    this.ref.closed.subscribe(() => (this.ref = null));
  }

  toggle(): void {
    if (this.ref) this.ref.close();
    else this.open();
  }
}
