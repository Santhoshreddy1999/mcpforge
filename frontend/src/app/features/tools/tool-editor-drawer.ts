import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import type { Tool } from '../../core/models/api';
import { DrawerLayoutComponent } from '../../shared/ui/dialog/dialog-layout';
import { guardDialogClose } from '../../shared/ui/dialog/guarded-close';
import { IconComponent } from '../../shared/ui/icon/icon';
import { ToolEditorComponent, type ToolEditorTab } from './editor/tool-editor';

export interface ToolEditorDrawerData {
  projectId: string;
  toolId: string | null;
  initialTab?: ToolEditorTab;
}

/** Closes with `true` when anything was saved, removed or duplicated. */
@Component({
  selector: 'mf-tool-editor-drawer',
  imports: [DrawerLayoutComponent, IconComponent, ToolEditorComponent],
  template: `
    <mf-drawer
      [title]="title()"
      description="Changes apply to the draft; generate a version to ship them."
      [canClose]="canClose"
    >
      <button
        drawerActions
        type="button"
        class="mr-1 hidden items-center gap-1 rounded-md px-2 py-1 text-xs text-fg-muted hover:bg-elevated hover:text-fg sm:inline-flex"
        (click)="openFullPage()"
      >
        <mf-icon name="external-link" class="size-3.5" /> Full page
      </button>
      <mf-tool-editor
        [projectId]="data.projectId"
        [toolId]="toolId()"
        [initialTab]="data.initialTab ?? 'general'"
        (saved)="onChanged($event.tool)"
        (removed)="ref.close(true)"
        (duplicated)="onChanged($event)"
        (closeRequested)="close()"
      />
    </mf-drawer>
  `,
})
export class ToolEditorDrawerComponent {
  protected readonly data = inject<ToolEditorDrawerData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
  private readonly router = inject(Router);

  private readonly editor = viewChild(ToolEditorComponent);
  protected readonly toolId = signal<string | null>(this.data.toolId);
  protected readonly title = signal(this.data.toolId ? 'Edit tool' : 'New tool');
  private changed = false;
  protected readonly canClose = guardDialogClose(() => this.editor()?.hasUnsavedChanges() ?? false);

  protected onChanged(tool: Tool): void {
    this.changed = true;
    this.toolId.set(tool.id);
    this.title.set(tool.name);
  }

  protected async close(): Promise<void> {
    if (await this.canClose()) this.ref.close(this.changed);
  }

  protected async openFullPage(): Promise<void> {
    if (!(await this.canClose())) return;
    this.ref.close(this.changed);
    void this.router.navigate([
      '/projects',
      this.data.projectId,
      'builder',
      'tools',
      this.toolId() ?? 'new',
    ]);
  }
}
