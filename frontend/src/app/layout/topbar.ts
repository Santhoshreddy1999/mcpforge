import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import { Component, inject, output } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { SessionService } from '../core/auth/session.service';
import { OrgContextService } from '../core/context/org-context.service';
import { ProjectContextService } from '../core/context/project-context.service';
import { ThemeService } from '../core/theme/theme.service';
import { humanize } from '../core/util/status';
import { IconButtonComponent } from '../shared/ui/icon-button';
import { IconComponent } from '../shared/ui/icon/icon';
import { AvatarComponent, KbdComponent } from '../shared/ui/misc';
import { ProjectSwitcherComponent } from './project-switcher';

@Component({
  selector: 'mf-topbar',
  imports: [
    CdkMenuTrigger,
    CdkMenu,
    CdkMenuItem,
    RouterLink,
    IconComponent,
    IconButtonComponent,
    AvatarComponent,
    KbdComponent,
    ProjectSwitcherComponent,
  ],
  host: {
    class:
      'sticky top-0 z-30 flex h-14 shrink-0 items-center gap-1.5 border-b border-line bg-canvas/85 px-2.5 backdrop-blur-md sm:gap-2 sm:px-4',
  },
  template: `
    <button
      mfIconButton
      icon="menu"
      label="Open navigation"
      class="lg:hidden"
      type="button"
      data-testid="open-nav"
      (click)="openNav.emit()"
    ></button>

    <button
      type="button"
      [cdkMenuTriggerFor]="orgMenu"
      class="hidden h-8 items-center gap-2 rounded-md px-2 text-[13px] font-medium text-fg-muted transition-colors hover:bg-elevated hover:text-fg aria-expanded:bg-elevated sm:flex"
      aria-label="Switch organization"
      data-testid="org-switcher"
    >
      <span
        class="grid size-5 place-items-center rounded-sm bg-elevated text-2xs font-semibold text-fg ring-1 ring-line"
      >
        {{ (org.current()?.organizationName ?? '?').slice(0, 1).toUpperCase() }}
      </span>
      <span class="max-w-40 truncate">{{
        org.current()?.organizationName ?? 'No organization'
      }}</span>
      <mf-icon name="chevrons-up-down" class="size-3.5 text-fg-subtle" />
    </button>
    <span class="hidden text-fg-subtle/60 sm:inline" aria-hidden="true">/</span>
    <mf-project-switcher />

    <div class="flex-1"></div>

    <button
      type="button"
      class="hidden h-8 w-64 items-center gap-2 rounded-md border border-line bg-surface px-2.5 text-xs text-fg-subtle shadow-soft transition-colors hover:border-line-strong hover:text-fg-muted md:flex"
      data-testid="command-trigger"
      (click)="openPalette.emit()"
    >
      <mf-icon name="search" class="size-3.5" />
      <span class="flex-1 text-left">Search or jump to…</span>
      <mf-kbd>{{ shortcut }}</mf-kbd>
    </button>
    <button
      mfIconButton
      icon="search"
      label="Search or jump to"
      class="md:hidden"
      type="button"
      (click)="openPalette.emit()"
    ></button>

    <button
      mfIconButton
      [icon]="theme.resolved() === 'dark' ? 'sun' : 'moon'"
      [label]="theme.resolved() === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'"
      type="button"
      data-testid="theme-toggle"
      (click)="theme.toggle()"
    ></button>

    <button
      type="button"
      [cdkMenuTriggerFor]="userMenu"
      class="ml-0.5 rounded-full ring-offset-2 ring-offset-canvas transition-shadow hover:ring-2 hover:ring-line-strong aria-expanded:ring-2 aria-expanded:ring-accent/60"
      aria-label="Account menu"
      data-testid="user-menu"
    >
      <mf-avatar [name]="session.user()?.displayName ?? session.user()?.email ?? ''" />
    </button>

    <ng-template #orgMenu>
      <div cdkMenu class="mf-menu w-64">
        <p class="mf-overline px-2 pt-1.5 pb-1">Organizations</p>
        @for (m of org.memberships(); track m.organizationId) {
          <button
            cdkMenuItem
            type="button"
            class="mf-menu-item"
            (cdkMenuItemTriggered)="switchOrg(m.organizationId)"
          >
            <span
              class="grid size-5 shrink-0 place-items-center rounded-sm bg-elevated text-2xs font-semibold text-fg ring-1 ring-line"
              >{{ m.organizationName.slice(0, 1).toUpperCase() }}</span
            >
            <span class="min-w-0 flex-1 truncate">{{ m.organizationName }}</span>
            <span class="text-2xs text-fg-subtle">{{ roleLabel(m.role) }}</span>
            @if (m.organizationId === org.currentId()) {
              <mf-icon name="check" class="size-3.5 text-accent-text" />
            }
          </button>
        }
        <div class="mf-menu-separator"></div>
        <a cdkMenuItem routerLink="/settings/organization" class="mf-menu-item"
          ><mf-icon name="building" class="size-3.5" /> Organization settings</a
        >
      </div>
    </ng-template>

    <ng-template #userMenu>
      <div cdkMenu class="mf-menu w-60">
        <div class="px-2 py-1.5">
          <p class="truncate text-[13px] font-medium text-fg">{{ session.user()?.displayName }}</p>
          <p class="truncate text-xs text-fg-subtle">{{ session.user()?.email }}</p>
        </div>
        <div class="mf-menu-separator"></div>
        <a cdkMenuItem routerLink="/settings/profile" class="mf-menu-item"
          ><mf-icon name="user" class="size-3.5" /> Profile</a
        >
        <a cdkMenuItem routerLink="/settings/api-keys" class="mf-menu-item"
          ><mf-icon name="key-round" class="size-3.5" /> API keys</a
        >
        <a cdkMenuItem routerLink="/settings/appearance" class="mf-menu-item"
          ><mf-icon name="sun" class="size-3.5" /> Appearance</a
        >
        <a cdkMenuItem routerLink="/settings/system" class="mf-menu-item"
          ><mf-icon name="heart-pulse" class="size-3.5" /> System status</a
        >
        <div class="mf-menu-separator"></div>
        <button
          cdkMenuItem
          type="button"
          class="mf-menu-item"
          data-testid="sign-out"
          (cdkMenuItemTriggered)="session.logout()"
        >
          <mf-icon name="log-out" class="size-3.5" /> Sign out
        </button>
      </div>
    </ng-template>
  `,
})
export class TopbarComponent {
  readonly openNav = output<void>();
  readonly openPalette = output<void>();

  protected readonly session = inject(SessionService);
  protected readonly org = inject(OrgContextService);
  protected readonly theme = inject(ThemeService);
  private readonly projects = inject(ProjectContextService);
  private readonly router = inject(Router);
  protected readonly shortcut =
    typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
      ? '⌘K'
      : 'Ctrl K';

  protected roleLabel(role: string): string {
    return humanize(role);
  }

  protected switchOrg(id: string): void {
    if (id === this.org.currentId()) return;
    this.org.select(id);
    const project = this.projects.current();
    if (project && project.organizationId !== id) this.projects.clear();
    void this.router.navigate(['/overview']);
  }
}
