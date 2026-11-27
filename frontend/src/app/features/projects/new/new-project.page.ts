import { Component, effect, inject, input, linkedSignal } from '@angular/core';
import { Router } from '@angular/router';
import { PageHeaderComponent } from '../../../shared/ui/page-header';
import { TabsComponent, type TabItem } from '../../../shared/ui/tabs';
import { AiBuilderComponent } from './ai-builder';
import { ImportManifestComponent } from './import-manifest';
import { TemplateGalleryComponent } from './template-gallery';
import { WizardComponent } from './wizard';

export type CreateMode = 'wizard' | 'template' | 'ai' | 'import';

const MODES: TabItem<CreateMode>[] = [
  { id: 'wizard', label: 'Guided wizard', icon: 'list-checks' },
  { id: 'template', label: 'Templates', icon: 'layers' },
  { id: 'ai', label: 'AI builder', icon: 'sparkles' },
  { id: 'import', label: 'Import', icon: 'upload' },
];

function parseMode(value: string | undefined): CreateMode {
  return value === 'template' || value === 'ai' || value === 'import' ? value : 'wizard';
}

@Component({
  selector: 'mf-new-project-page',
  imports: [
    PageHeaderComponent,
    TabsComponent,
    WizardComponent,
    TemplateGalleryComponent,
    AiBuilderComponent,
    ImportManifestComponent,
  ],
  template: `
    <div class="mf-page">
      <mf-page-header
        title="Create a project"
        description="A project becomes one MCP server. Pick how you’d like to start — everything can be changed later in the MCP Builder."
        [breadcrumbs]="[{ label: 'Projects', link: '/projects' }, { label: 'New project' }]"
      />
      <mf-tabs class="mt-5" label="How to start" [tabs]="modes" [(active)]="active" />
      <div class="mt-6">
        @switch (active()) {
          @case ('wizard') {
            <mf-project-wizard />
          }
          @case ('template') {
            <mf-template-gallery />
          }
          @case ('ai') {
            <mf-ai-builder />
          }
          @case ('import') {
            <mf-import-manifest />
          }
        }
      </div>
    </div>
  `,
})
export class NewProjectPage {
  private readonly router = inject(Router);

  readonly mode = input<string | undefined>();

  protected readonly modes = MODES;
  protected readonly active = linkedSignal(() => parseMode(this.mode()));

  constructor() {
    effect(() => {
      const mode = this.active();
      if (mode !== parseMode(this.mode())) {
        void this.router.navigate([], {
          queryParams: { mode: mode === 'wizard' ? null : mode },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        });
      }
    });
  }
}
