import { Component, computed, inject, input, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { Tool } from '../../../core/models/api';
import { warnOnUnload, type HasUnsavedChanges } from '../../../shared/unsaved-changes';
import { IconComponent } from '../../../shared/ui/icon/icon';
import { ToolHandoffService } from '../tool-handoff.service';
import { ToolEditorComponent, type ToolEditorTab } from './tool-editor';

const TABS = new Set<ToolEditorTab>([
  'general',
  'input',
  'output',
  'handler',
  'access',
  'examples',
  'schema',
  'test',
  'history',
]);

/** `/projects/:projectId/builder/tools/:toolId` (`new` creates a tool). */
@Component({
  selector: 'mf-tool-editor-page',
  imports: [RouterLink, IconComponent, ToolEditorComponent],
  host: { '(window:beforeunload)': 'onBeforeUnload($event)' },
  template: `
    <a
      [routerLink]="['/projects', projectId(), 'builder', 'tools']"
      class="mb-4 inline-flex items-center gap-1 text-xs text-fg-muted transition-colors hover:text-fg"
    >
      <mf-icon name="arrow-left" class="size-3.5" />
      All tools
    </a>
    <mf-tool-editor
      [projectId]="projectId()"
      [toolId]="id()"
      [seed]="seed"
      [initialTab]="startTab()"
      (saved)="onSaved($event.tool, $event.created)"
      (removed)="backToList()"
      (duplicated)="open($event)"
      (closeRequested)="backToList()"
    />
  `,
})
export class ToolEditorPage implements HasUnsavedChanges {
  private readonly router = inject(Router);

  readonly projectId = input.required<string>();
  readonly toolId = input.required<string>();
  /** `?tab=test` etc. */
  readonly tab = input<string | undefined>(undefined);

  private readonly editor = viewChild(ToolEditorComponent);
  protected readonly id = computed(() => (this.toolId() === 'new' ? null : this.toolId()));
  protected readonly startTab = computed<ToolEditorTab>(() => {
    const tab = this.tab() as ToolEditorTab | undefined;
    return tab && TABS.has(tab) ? tab : 'general';
  });
  protected readonly seed = this.takeSeed();

  hasUnsavedChanges(): boolean {
    return this.editor()?.hasUnsavedChanges() ?? false;
  }

  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    warnOnUnload(event, this.hasUnsavedChanges());
  }

  protected onSaved(tool: Tool, created: boolean): void {
    if (created)
      void this.router.navigate(['/projects', this.projectId(), 'builder', 'tools', tool.id], {
        replaceUrl: true,
      });
  }

  protected open(tool: Tool): void {
    void this.router.navigate(['/projects', this.projectId(), 'builder', 'tools', tool.id]);
  }

  protected backToList(): void {
    void this.router.navigate(['/projects', this.projectId(), 'builder', 'tools']);
  }

  /** Inputs aren't set yet in field initialisers, so the route snapshot is read once. */
  private takeSeed() {
    const params = inject(ActivatedRoute).snapshot.paramMap;
    return params.get('toolId') === 'new'
      ? inject(ToolHandoffService).take(params.get('projectId') ?? '')
      : null;
  }
}
