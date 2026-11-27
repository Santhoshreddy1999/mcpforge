import { Component, computed, effect, inject, input } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
import { ApiError } from '../../core/api/api-error';
import { ProjectContextService } from '../../core/context/project-context.service';
import { projectCapabilities } from '../../core/util/roles';
import {
  humanize,
  projectStatusView,
  serverStatusView,
  versionStatusView,
} from '../../core/util/status';
import { BadgeComponent, StatusDotComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CardComponent } from '../../shared/ui/card';
import { SkeletonComponent } from '../../shared/ui/misc';
import { BreadcrumbsComponent } from '../../shared/ui/page-header';
import { EmptyStateComponent, ErrorStateComponent } from '../../shared/ui/states';
import { TabNavComponent, type TabLink } from '../../shared/ui/tabs';

@Component({
  selector: 'mf-builder-layout',
  imports: [
    RouterOutlet,
    RouterLink,
    BreadcrumbsComponent,
    TabNavComponent,
    BadgeComponent,
    StatusDotComponent,
    ButtonComponent,
    CardComponent,
    SkeletonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
  ],
  template: `
    <div class="mf-page pb-0 lg:pb-0">
      @if (context.project.isLoading() && !project()) {
        <mf-skeleton class="h-4 w-40" />
        <mf-skeleton class="mt-3 h-8 w-72" />
        <mf-skeleton class="mt-6 h-10 w-full" />
      } @else if (context.project.error() && !project()) {
        @if (notFound()) {
          <div class="mf-card mt-6">
            <mf-empty-state
              icon="compass"
              title="Project not found"
              description="It may have been deleted, or you don’t have access to it."
            >
              <a mfButton variant="primary" routerLink="/projects">Back to projects</a>
            </mf-empty-state>
          </div>
        } @else {
          <mf-card class="mt-6"
            ><mf-error-state
              [error]="context.project.error()"
              title="The project couldn’t be loaded"
              (retry)="context.reload()"
          /></mf-card>
        }
      } @else if (project(); as p) {
        <mf-breadcrumbs [items]="[{ label: 'Projects', link: '/projects' }, { label: p.name }]" />
        <div class="mt-2 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h1
                class="truncate text-xl font-semibold tracking-tight text-fg sm:text-2xl"
                data-testid="builder-title"
              >
                {{ p.name }}
              </h1>
              <mf-badge [mono]="true">{{ p.language }}</mf-badge>
              @if (p.status !== 'ACTIVE') {
                <mf-badge [tone]="statusView(p.status).tone">{{
                  statusView(p.status).label
                }}</mf-badge>
              }
              <mf-badge tone="neutral" icon="user">{{ roleLabel(p.myRole) }}</mf-badge>
            </div>
            <p class="mt-1 line-clamp-2 max-w-3xl text-[13px] text-fg-muted">
              {{
                p.description ||
                  'No description yet — add one on the Overview tab so AI clients know what this server is for.'
              }}
            </p>
          </div>
          <div class="flex shrink-0 flex-wrap items-center gap-2">
            <a
              [routerLink]="['/projects', p.id, 'builder', 'server']"
              class="inline-flex h-8 items-center gap-2 rounded-md border border-line bg-surface px-2.5 text-xs text-fg-muted shadow-soft transition-colors hover:border-line-strong hover:text-fg"
              data-testid="server-pill"
            >
              <mf-status-dot [tone]="server().tone" [pulse]="!!server().pulse" />
              {{ server().label }}
              @if (p.latestVersion; as v) {
                <span class="h-3 w-px bg-line" aria-hidden="true"></span>
                <span class="text-2xs text-fg-subtle"
                  >latest <span class="font-mono">v{{ v.semver }}</span></span
                >
                @if (v.status === 'GENERATED') {
                  <mf-badge tone="warning">unapproved</mf-badge>
                }
              }
            </a>
            <a
              mfButton
              size="sm"
              icon="flask-conical"
              routerLink="/playground"
              [queryParams]="{ project: p.id }"
              >Playground</a
            >
            <a
              mfButton
              size="sm"
              variant="primary"
              icon="play"
              [routerLink]="['/projects', p.id, 'builder', 'server']"
              >Run</a
            >
          </div>
        </div>
        <mf-tab-nav class="mt-5" label="Builder sections" [links]="tabs()" />
      }
    </div>
    @if (project()) {
      <div class="mf-page pt-5 lg:pt-6">
        <router-outlet />
      </div>
    }
  `,
})
export class BuilderLayoutComponent {
  protected readonly context = inject(ProjectContextService);

  readonly projectId = input.required<string>();

  protected readonly project = computed(() => {
    const p = this.context.current();
    return p && p.id === this.projectId() ? p : null;
  });
  protected readonly capabilities = computed(() => projectCapabilities(this.project()?.myRole));
  protected readonly server = computed(() => serverStatusView(this.project()?.serverStatus));
  protected readonly notFound = computed(() => {
    const e = this.context.project.error();
    return e instanceof ApiError && (e.status === 404 || e.status === 403);
  });

  protected readonly tabs = computed<TabLink[]>(() => {
    const p = this.project();
    if (!p) return [];
    const base = ['/projects', p.id, 'builder'];
    return [
      { label: 'Overview', link: [...base, 'overview'], icon: 'layout-dashboard' },
      { label: 'Tools', link: [...base, 'tools'], icon: 'wrench', badge: p.toolCount },
      {
        label: 'Resources',
        link: [...base, 'resources'],
        icon: 'file-text',
        badge: p.resourceCount,
      },
      {
        label: 'Prompts',
        link: [...base, 'prompts'],
        icon: 'message-square',
        badge: p.promptCount,
      },
      {
        label: 'Integrations',
        link: [...base, 'integrations'],
        icon: 'plug',
        badge: p.integrationCount,
      },
      { label: 'Auth & Security', link: [...base, 'security'], icon: 'shield' },
      { label: 'Environment & Secrets', link: [...base, 'environment'], icon: 'key-round' },
      { label: 'Manifest', link: [...base, 'manifest'], icon: 'file-code' },
      { label: 'Code', link: [...base, 'code'], icon: 'code' },
      {
        label: 'Versions',
        link: [...base, 'versions'],
        icon: 'package',
        badge: p.latestVersion ? `v${p.latestVersion.semver}` : null,
      },
      { label: 'Server', link: [...base, 'server'], icon: 'server' },
    ];
  });

  protected statusView = projectStatusView;
  protected versionView = versionStatusView;

  constructor() {
    effect(() => {
      const id = this.projectId();
      if (id !== this.context.projectId()) this.context.set(id);
    });
  }

  protected roleLabel(role: string): string {
    return humanize(role);
  }
}
