import { Component, inject, input } from '@angular/core';
import { ProjectContextService } from '../../../core/context/project-context.service';
import { IntegrationsPanelComponent } from '../../integrations/integrations-panel';

@Component({
  selector: 'mf-builder-integrations-tab',
  imports: [IntegrationsPanelComponent],
  template: `<mf-integrations-panel
    [projectId]="projectId()"
    [role]="context.current()?.myRole"
  />`,
})
export class BuilderIntegrationsTab {
  protected readonly context = inject(ProjectContextService);
  readonly projectId = input.required<string>();
}
