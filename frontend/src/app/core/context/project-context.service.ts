import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { rxResource, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRouteSnapshot, NavigationEnd, Router } from '@angular/router';
import { catchError, filter, throwError } from 'rxjs';
import { ProjectsApi } from '../api/projects.api';
import { ApiError } from '../api/api-error';
import { readStored, writeStored } from '../util/storage';
import { OrgContextService } from './org-context.service';

const PROJECT_KEY = 'mcpforge.projectId';

/** Pages that take the current project from `?project=` instead of a path segment. */
const QUERY_SCOPED = [
  '/integrations',
  '/playground',
  '/tools',
  '/assistant',
  '/settings/permissions',
  '/settings/api-keys',
];

/**
 * The project the user is working on. It follows the URL (`/projects/:projectId/...` or
 * `?project=`) and is remembered across reloads so project-scoped pages open where the user
 * left off.
 */
@Injectable({ providedIn: 'root' })
export class ProjectContextService {
  private readonly router = inject(Router);
  private readonly api = inject(ProjectsApi);
  private readonly org = inject(OrgContextService);
  private readonly _projectId = signal<string | null>(readStored(PROJECT_KEY));

  readonly projectId = this._projectId.asReadonly();

  readonly project = rxResource({
    params: () => this._projectId() ?? undefined,
    stream: ({ params }) =>
      this.api.get(params).pipe(
        catchError((error: unknown) => {
          // Forget a remembered project that no longer exists, but not one the URL asks for:
          // that page renders its own "not found" state (clearing would re-trigger the load).
          const gone = error instanceof ApiError && (error.status === 404 || error.status === 403);
          if (gone && !this.router.url.includes(params)) this.clear();
          return throwError(() => error);
        }),
      ),
  });

  readonly current = computed(() => (this.project.hasValue() ? this.project.value() : null));

  constructor() {
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe(() => {
        const id = findProjectId(this.router.routerState.snapshot.root);
        if (id && id !== this._projectId()) this.set(id);
      });

    // Opening a project of another organization (deep link, palette) moves the org context
    // along with it; switching organization explicitly clears the project instead.
    effect(() => {
      const project = this.current();
      if (!project) return;
      const orgId = untracked(() => this.org.currentId());
      if (orgId && project.organizationId !== orgId) this.org.select(project.organizationId);
    });
  }

  /** Switches project and keeps the user on the equivalent page. */
  select(projectId: string): void {
    const url = this.router.url.split('?')[0];
    this.set(projectId);
    const builder = /^\/projects\/[^/]+\/builder(?:\/([^/]+))?/.exec(url);
    if (builder) {
      void this.router.navigate(['/projects', projectId, 'builder', builder[1] ?? 'overview']);
    } else if (url.startsWith('/monitoring/projects/')) {
      void this.router.navigate(['/monitoring/projects', projectId]);
    } else if (/^\/deployments\/[^/]+\//.test(url)) {
      void this.router.navigate(['/deployments']);
    } else if (QUERY_SCOPED.some((prefix) => url === prefix || url.startsWith(`${prefix}/`))) {
      void this.router.navigate([], {
        queryParams: { project: projectId },
        queryParamsHandling: 'merge',
      });
    }
  }

  set(projectId: string): void {
    this._projectId.set(projectId);
    writeStored(PROJECT_KEY, projectId);
  }

  clear(): void {
    this._projectId.set(null);
    writeStored(PROJECT_KEY, null);
  }

  reload(): void {
    this.project.reload();
  }
}

function findProjectId(root: ActivatedRouteSnapshot): string | null {
  let node: ActivatedRouteSnapshot | null = root;
  let found: string | null = null;
  while (node) {
    found = node.paramMap.get('projectId') ?? found;
    node = node.firstChild;
  }
  return found ?? root.queryParamMap.get('project');
}
