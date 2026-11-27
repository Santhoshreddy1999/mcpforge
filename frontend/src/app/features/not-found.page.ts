import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent } from '../shared/ui/button';
import { EmptyStateComponent } from '../shared/ui/states';

@Component({
  selector: 'mf-not-found-page',
  imports: [RouterLink, ButtonComponent, EmptyStateComponent],
  template: `
    <div class="mf-page">
      <h1 class="sr-only">Page not found</h1>
      <div class="mf-card mt-10">
        <mf-empty-state
          icon="compass"
          title="This page doesn’t exist"
          description="The link may be outdated, or the resource was deleted or isn’t visible to your account."
        >
          <a mfButton variant="primary" routerLink="/overview" icon="layout-dashboard"
            >Back to overview</a
          >
          <a mfButton routerLink="/projects" icon="folder-kanban">Browse projects</a>
        </mf-empty-state>
      </div>
    </div>
  `,
})
export class NotFoundPage {}
