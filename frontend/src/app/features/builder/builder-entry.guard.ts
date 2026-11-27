import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { ProjectContextService } from '../../core/context/project-context.service';

/** `/builder` opens the current project's builder, or falls through to the project picker. */
export const builderEntryGuard: CanActivateFn = () => {
  const projectId = inject(ProjectContextService).projectId();
  return projectId
    ? inject(Router).createUrlTree(['/projects', projectId, 'builder', 'overview'])
    : true;
};
