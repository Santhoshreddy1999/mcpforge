import { Component, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ProjectsApi } from '../../core/api/projects.api';
import { OrgContextService } from '../../core/context/org-context.service';
import { formatRelative } from '../../core/util/format';
import { serverStatusView } from '../../core/util/status';
import { BadgeComponent, StatusDotComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CardComponent } from '../../shared/ui/card';
import { IconComponent } from '../../shared/ui/icon/icon';
import { SkeletonComponent } from '../../shared/ui/misc';
import { PageHeaderComponent } from '../../shared/ui/page-header';
import { EmptyStateComponent, ErrorStateComponent } from '../../shared/ui/states';

/** Shown at `/builder` when no project is selected yet. */
@Component({
  selector: 'mf-builder-entry',
  imports: [
    RouterLink,
    BadgeComponent,
    StatusDotComponent,
    ButtonComponent,
    CardComponent,
    IconComponent,
    SkeletonComponent,
    PageHeaderComponent,
    EmptyStateComponent,
    ErrorStateComponent,
  ],
  template: `
    <div class="mf-page">
      <mf-page-header
        title="MCP Builder"
        icon="blocks"
        description="Pick a project to design its tools, resources, prompts and integrations, then generate and run the server."
      >
        <a headerActions mfButton variant="primary" icon="plus" routerLink="/projects/new"
          >New project</a
        >
      </mf-page-header>

      @if (projects.isLoading()) {
        <div class="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          @for (i of [1, 2, 3]; track i) {
            <mf-skeleton class="h-28 w-full" />
          }
        </div>
      } @else if (projects.error()) {
        <mf-card class="mt-6"
          ><mf-error-state
            [error]="projects.error()"
            title="Projects couldn’t be loaded"
            (retry)="projects.reload()"
        /></mf-card>
      } @else if (projects.hasValue() && projects.value().items.length === 0) {
        <mf-card class="mt-6">
          <mf-empty-state
            icon="blocks"
            title="No projects yet"
            description="Create a project first — from a template, a description for the AI builder, or an existing manifest."
          >
            <a mfButton variant="primary" icon="plus" routerLink="/projects/new"
              >Create a project</a
            >
          </mf-empty-state>
        </mf-card>
      } @else if (projects.hasValue()) {
        <ul class="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Projects">
          @for (p of projects.value().items; track p.id) {
            <li>
              <a
                [routerLink]="['/projects', p.id, 'builder', 'overview']"
                class="mf-card block h-full p-4 transition-colors duration-150 hover:border-line-strong"
              >
                <div class="flex items-start justify-between gap-3">
                  <p class="truncate text-sm font-semibold text-fg">{{ p.name }}</p>
                  <mf-badge [mono]="true">{{ p.language }}</mf-badge>
                </div>
                <p class="mt-1 line-clamp-2 text-xs text-fg-muted">
                  {{ p.description || 'No description' }}
                </p>
                <div class="mt-3 flex items-center gap-3 text-2xs text-fg-subtle">
                  <span class="inline-flex items-center gap-1.5"
                    ><mf-status-dot [tone]="server(p.serverStatus).tone" />{{
                      server(p.serverStatus).label
                    }}</span
                  >
                  <span class="inline-flex items-center gap-1"
                    ><mf-icon name="wrench" class="size-3" />{{ p.toolCount }}</span
                  >
                  <span class="ml-auto">{{ relative(p.updatedAt) }}</span>
                </div>
              </a>
            </li>
          }
        </ul>
        <div class="mt-4">
          <a mfButton variant="ghost" size="sm" iconRight="arrow-right" routerLink="/projects"
            >All projects</a
          >
        </div>
      }
    </div>
  `,
})
export class BuilderEntryPage {
  private readonly api = inject(ProjectsApi);
  private readonly org = inject(OrgContextService);

  protected readonly projects = rxResource({
    params: () => ({ organizationId: this.org.currentId() ?? undefined }),
    stream: ({ params }) =>
      this.api.list({
        organizationId: params.organizationId,
        size: 9,
        sort: 'updatedAt,desc',
        status: 'ACTIVE',
      }),
  });
  protected readonly server = serverStatusView;
  protected readonly relative = (iso: string) => formatRelative(iso);
}
