import {
  CdkConnectedOverlay,
  CdkOverlayOrigin,
  type ConnectedPosition,
} from '@angular/cdk/overlay';
import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { map, switchMap, timer } from 'rxjs';
import { ProjectsApi } from '../core/api/projects.api';
import { OrgContextService } from '../core/context/org-context.service';
import { ProjectContextService } from '../core/context/project-context.service';
import { serverStatusView } from '../core/util/status';
import { StatusDotComponent } from '../shared/ui/badge';
import { IconComponent } from '../shared/ui/icon/icon';
import { SpinnerComponent } from '../shared/ui/spinner';

const POSITIONS: ConnectedPosition[] = [
  { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 6 },
];

/** Top-bar project picker. The selection is mirrored into the URL by ProjectContextService. */
@Component({
  selector: 'mf-project-switcher',
  imports: [
    CdkConnectedOverlay,
    CdkOverlayOrigin,
    IconComponent,
    StatusDotComponent,
    SpinnerComponent,
  ],
  template: `
    <button
      type="button"
      cdkOverlayOrigin
      #origin="cdkOverlayOrigin"
      class="flex h-8 max-w-[52vw] items-center gap-2 rounded-md px-2 text-[13px] font-medium text-fg transition-colors hover:bg-elevated sm:max-w-72"
      [attr.aria-expanded]="open()"
      aria-haspopup="dialog"
      data-testid="project-switcher"
      (click)="toggle()"
    >
      <mf-icon name="box" class="size-4 shrink-0 text-fg-subtle" />
      <span class="truncate">{{ current()?.name ?? 'Select project' }}</span>
      <mf-icon name="chevrons-up-down" class="size-3.5 shrink-0 text-fg-subtle" />
    </button>
    <ng-template
      cdkConnectedOverlay
      [cdkConnectedOverlayOrigin]="origin"
      [cdkConnectedOverlayOpen]="open()"
      [cdkConnectedOverlayPositions]="positions"
      (overlayOutsideClick)="close()"
      (detach)="close()"
      (overlayKeydown)="onOverlayKey($event)"
    >
      <div class="mf-menu w-80 p-0" role="dialog" aria-label="Switch project">
        <div class="border-b border-line p-2">
          <div class="relative">
            <mf-icon
              name="search"
              class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-subtle"
            />
            <input
              #search
              class="mf-input h-8 py-1 pl-8 text-xs"
              placeholder="Find a project…"
              aria-label="Find a project"
              [value]="query()"
              (input)="onQuery($event)"
              (keydown)="onKey($event)"
            />
          </div>
        </div>
        <ul class="max-h-72 overflow-y-auto p-1" role="listbox" aria-label="Projects">
          @if (projects.isLoading() && !projects.hasValue()) {
            <li class="flex items-center gap-2 px-2 py-3 text-xs text-fg-subtle">
              <mf-spinner class="size-3.5" /> Loading projects…
            </li>
          } @else if (projects.error()) {
            <li class="px-2 py-3 text-xs text-danger">Couldn’t load projects.</li>
          } @else {
            @for (project of list(); track project.id; let i = $index) {
              <li role="option" [attr.aria-selected]="project.id === projectId()">
                <button
                  type="button"
                  class="mf-menu-item"
                  [class.bg-elevated]="i === active()"
                  [class.text-fg]="i === active()"
                  (mouseenter)="active.set(i)"
                  (click)="choose(project.id)"
                >
                  <mf-status-dot
                    [tone]="dot(project.serverStatus).tone"
                    [pulse]="!!dot(project.serverStatus).pulse"
                    [label]="dot(project.serverStatus).label"
                  />
                  <span class="min-w-0 flex-1 truncate">{{ project.name }}</span>
                  <span class="shrink-0 font-mono text-2xs text-fg-subtle"
                    >{{ project.toolCount }} tools</span
                  >
                  @if (project.id === projectId()) {
                    <mf-icon name="check" class="size-3.5 text-accent-text" />
                  }
                </button>
              </li>
            } @empty {
              <li class="px-2 py-3 text-xs text-fg-subtle">
                {{ query() ? 'No projects match “' + query() + '”.' : 'No projects yet.' }}
              </li>
            }
          }
        </ul>
        <div class="flex items-center gap-1 border-t border-line p-1">
          <button type="button" class="mf-menu-item" (click)="go('/projects')">
            <mf-icon name="folder-kanban" class="size-3.5" /> All projects
          </button>
          <button type="button" class="mf-menu-item" (click)="go('/projects/new')">
            <mf-icon name="plus" class="size-3.5" /> New project
          </button>
        </div>
      </div>
    </ng-template>
  `,
})
export class ProjectSwitcherComponent {
  private readonly api = inject(ProjectsApi);
  private readonly router = inject(Router);
  private readonly org = inject(OrgContextService);
  private readonly context = inject(ProjectContextService);
  private readonly search = viewChild<ElementRef<HTMLInputElement>>('search');

  protected readonly positions = POSITIONS;
  protected readonly open = signal(false);
  protected readonly query = signal('');
  protected readonly active = signal(0);
  protected readonly current = this.context.current;
  protected readonly projectId = this.context.projectId;

  protected readonly projects = rxResource({
    params: () =>
      this.open()
        ? { q: this.query().trim(), organizationId: this.org.currentId() ?? undefined }
        : undefined,
    stream: ({ params }) =>
      timer(params.q ? 220 : 0).pipe(
        switchMap(() =>
          this.api.list({
            q: params.q || undefined,
            organizationId: params.organizationId,
            size: 8,
            sort: 'updatedAt,desc',
          }),
        ),
        map((page) => page.items),
      ),
  });

  protected readonly list = computed(() => (this.projects.hasValue() ? this.projects.value() : []));

  protected dot(status: Parameters<typeof serverStatusView>[0]) {
    return serverStatusView(status);
  }

  toggle(): void {
    if (this.open()) this.close();
    else {
      this.query.set('');
      this.active.set(0);
      this.open.set(true);
      setTimeout(() => this.search()?.nativeElement.focus(), 30);
    }
  }

  close(): void {
    this.open.set(false);
  }

  protected onQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
    this.active.set(0);
  }

  protected onKey(event: KeyboardEvent): void {
    const items = this.list();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.active.set(Math.min(items.length - 1, this.active() + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.active.set(Math.max(0, this.active() - 1));
    } else if (event.key === 'Enter' && items[this.active()]) {
      event.preventDefault();
      this.choose(items[this.active()].id);
    }
  }

  protected onOverlayKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') this.close();
  }

  protected choose(id: string): void {
    this.close();
    const url = this.router.url;
    this.context.select(id);
    if (
      url.startsWith('/overview') ||
      url === '/projects' ||
      url.startsWith('/projects?') ||
      url.startsWith('/builder')
    ) {
      void this.router.navigate(['/projects', id, 'builder', 'overview']);
    }
  }

  protected go(url: string): void {
    this.close();
    void this.router.navigateByUrl(url);
  }
}
