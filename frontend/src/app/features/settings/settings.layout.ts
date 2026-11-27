import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { IconComponent } from '../../shared/ui/icon/icon';
import type { IconName } from '../../shared/ui/icon/icons';
import { PageHeaderComponent } from '../../shared/ui/page-header';
import { TabNavComponent, type TabLink } from '../../shared/ui/tabs';

interface Section {
  label: string;
  path: string;
  icon: IconName;
  group: 'Account' | 'Workspace' | 'Platform';
}

const SECTIONS: Section[] = [
  { label: 'Profile', path: 'profile', icon: 'user', group: 'Account' },
  { label: 'Password & security', path: 'security', icon: 'lock', group: 'Account' },
  { label: 'Appearance', path: 'appearance', icon: 'palette', group: 'Account' },
  { label: 'Organization', path: 'organization', icon: 'building', group: 'Workspace' },
  { label: 'Project access', path: 'permissions', icon: 'users', group: 'Workspace' },
  { label: 'API keys', path: 'api-keys', icon: 'key-round', group: 'Workspace' },
  { label: 'System status', path: 'system', icon: 'heart-pulse', group: 'Platform' },
];

@Component({
  selector: 'mf-settings-layout',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    IconComponent,
    PageHeaderComponent,
    TabNavComponent,
  ],
  template: `
    <div class="mf-page">
      <mf-page-header
        title="Settings"
        icon="settings"
        description="Your account, organization access and the platform’s health."
      />
      <mf-tab-nav class="mt-5 lg:hidden" [links]="tabLinks" label="Settings sections" />
      <div class="mt-6 grid gap-8 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav class="hidden lg:block" aria-label="Settings sections">
          @for (group of groups; track group) {
            <p class="mf-overline mb-1.5 px-2.5" [class.mt-5]="!$first">{{ group }}</p>
            <ul class="space-y-0.5">
              @for (s of byGroup(group); track s.path) {
                <li>
                  <a
                    [routerLink]="s.path"
                    routerLinkActive
                    ariaCurrentWhenActive="page"
                    class="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] text-fg-muted transition-colors hover:bg-elevated hover:text-fg aria-[current=page]:bg-elevated aria-[current=page]:font-medium aria-[current=page]:text-fg"
                  >
                    <mf-icon [name]="s.icon" class="size-4" />
                    {{ s.label }}
                  </a>
                </li>
              }
            </ul>
          }
        </nav>
        <div class="min-w-0">
          <router-outlet />
        </div>
      </div>
    </div>
  `,
})
export class SettingsLayout {
  protected readonly groups: Section['group'][] = ['Account', 'Workspace', 'Platform'];
  protected readonly tabLinks: TabLink[] = SECTIONS.map((s) => ({
    label: s.label,
    link: s.path,
    icon: s.icon,
  }));

  protected byGroup(group: Section['group']): Section[] {
    return SECTIONS.filter((s) => s.group === group);
  }
}
