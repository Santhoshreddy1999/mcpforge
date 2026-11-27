import { Component, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ProjectsApi } from '../../core/api/projects.api';
import { OrgContextService } from '../../core/context/org-context.service';
import { ProjectContextService } from '../../core/context/project-context.service';
import { formatRelative } from '../../core/util/format';
import { ButtonComponent } from '../../shared/ui/button';
import { IconComponent } from '../../shared/ui/icon/icon';
import { SkeletonComponent } from '../../shared/ui/misc';
import { ErrorStateComponent } from '../../shared/ui/states';

/** Placeholder for project-scoped pages opened without a project: pick one or create one. */
@Component({
  selector: 'mf-project-required',
  imports: [RouterLink, ButtonComponent, IconComponent, SkeletonComponent, ErrorStateComponent],
  template: `
    <section class="mf-card p-6 sm:p-8" data-testid="project-required">
      <div class="mx-auto max-w-lg text-center">
        <span
          class="mx-auto mb-3 grid size-11 place-items-center rounded-xl border border-line bg-elevated text-fg-muted"
          ><mf-icon name="folder-kanban" class="size-5"
        /></span>
        <h2 class="text-[15px] font-semibold text-fg">{{ title() }}</h2>
        <p class="mt-1 text-[13px] text-fg-muted">{{ description() }}</p>
      </div>
      @if (projects.error()) {
        <mf-error-state [compact]="true" [error]="projects.error()" (retry)="projects.reload()" />
      } @else if (!projects.hasValue()) {
        <div class="mx-auto mt-6 grid max-w-2xl gap-2 sm:grid-cols-2">
          @for (i of [1, 2, 3, 4]; track i) {
            <mf-skeleton class="h-14 w-full" />
          }
        </div>
      } @else if (projects.value().items.length) {
        <ul class="mx-auto mt-6 grid max-w-2xl gap-2 sm:grid-cols-2" aria-label="Projects">
          @for (p of projects.value().items; track p.id) {
            <li>
              <button
                type="button"
                class="flex w-full items-center gap-3 rounded-lg border border-line bg-surface px-3 py-2.5 text-left transition-colors hover:border-accent/50 hover:bg-accent/5"
                (click)="context.select(p.id)"
              >
                <span
                  class="grid size-8 shrink-0 place-items-center rounded-md bg-elevated font-mono text-xs font-semibold text-fg-muted uppercase"
                  >{{ p.name.slice(0, 2) }}</span
                >
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-[13px] font-medium text-fg">{{ p.name }}</span>
                  <span class="block text-2xs text-fg-subtle"
                    >{{ p.toolCount }} tools · updated {{ relative(p.updatedAt) }}</span
                  >
                </span>
                <mf-icon name="chevron-right" class="size-4 text-fg-subtle" />
              </button>
            </li>
          }
        </ul>
      }
      <div class="mt-6 flex justify-center gap-2">
        <a mfButton variant="ghost" size="sm" routerLink="/projects">All projects</a>
        <a mfButton variant="primary" size="sm" icon="plus" routerLink="/projects/new"
          >New project</a
        >
      </div>
    </section>
  `,
})
export class ProjectRequiredComponent {
  private readonly api = inject(ProjectsApi);
  private readonly org = inject(OrgContextService);
  protected readonly context = inject(ProjectContextService);

  readonly title = input('Choose a project');
  readonly description = input('This page works on one project at a time.');

  protected readonly projects = rxResource({
    params: () => ({ organizationId: this.org.currentId() ?? undefined }),
    stream: ({ params }) =>
      this.api.list({
        organizationId: params.organizationId,
        size: 8,
        sort: 'updatedAt,desc',
        status: 'ACTIVE',
      }),
  });
  protected readonly relative = (iso: string) => formatRelative(iso);
}
