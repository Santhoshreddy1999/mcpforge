import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { ProjectContextService } from '../../../core/context/project-context.service';
import type { ProjectDetail } from '../../../core/models/api';
import { ToastService } from '../../../core/notify/toast.service';

@Injectable({ providedIn: 'root' })
export class ProjectCreatedHandler {
  private readonly context = inject(ProjectContextService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  done(project: ProjectDetail, message?: string): void {
    this.context.set(project.id);
    this.toast.success(
      `${project.name} created`,
      message ?? 'Next: review the checklist on the project overview.',
    );
    void this.router.navigate(['/projects', project.id, 'builder', 'overview']);
  }
}
