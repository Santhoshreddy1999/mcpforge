import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProjectContextService } from '../../core/context/project-context.service';
import { ButtonComponent } from '../../shared/ui/button';
import { PageHeaderComponent } from '../../shared/ui/page-header';
import { ProjectRequiredComponent } from '../projects/project-required';
import { IntegrationsPanelComponent } from './integrations-panel';

/** `/integrations?project=` — integrations of the selected project. */
@Component({
  selector: 'mf-integrations-page',
  imports: [
    RouterLink,
    ButtonComponent,
    PageHeaderComponent,
    ProjectRequiredComponent,
    IntegrationsPanelComponent,
  ],
  template: `
    <div class="mf-page">
      <mf-page-header
        title="Integrations"
        icon="plug"
        description="Connect REST APIs, databases, file systems and LLM providers. Tools use integrations through their handlers."
      >
        @if (projectId(); as id) {
          <a
            headerActions
            mfButton
            size="sm"
            variant="ghost"
            icon="key-round"
            [routerLink]="['/projects', id, 'builder', 'environment']"
            >Secrets</a
          >
        }
      </mf-page-header>
      <div class="mt-6">
        @if (projectId(); as id) {
          <mf-integrations-panel [projectId]="id" [role]="role()" />
        } @else {
          <mf-project-required
            description="Integrations belong to a project. Pick the project to connect systems to."
          />
        }
      </div>
    </div>
  `,
})
export class IntegrationsPage {
  private readonly context = inject(ProjectContextService);
  readonly project = input<string | undefined>();

  protected readonly projectId = computed(() => this.project() ?? this.context.projectId());
  protected readonly role = computed(() => {
    const p = this.context.current();
    return p && p.id === this.projectId() ? p.myRole : null;
  });
}
