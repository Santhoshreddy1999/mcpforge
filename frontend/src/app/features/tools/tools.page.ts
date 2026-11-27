import { Component, computed, inject, input, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ProjectContextService } from '../../core/context/project-context.service';
import type { Tool } from '../../core/models/api';
import type { ApprovalStatus } from '../../core/models/manifest';
import { ButtonComponent } from '../../shared/ui/button';
import { DialogService } from '../../shared/ui/dialog/dialog.service';
import { IconComponent } from '../../shared/ui/icon/icon';
import { PageHeaderComponent } from '../../shared/ui/page-header';
import { ProjectRequiredComponent } from '../projects/project-required';
import type { ToolEditorTab } from './editor/tool-editor';
import { ToolEditorDrawerComponent, type ToolEditorDrawerData } from './tool-editor-drawer';
import { ToolListComponent, type ApprovalFilter } from './tool-list';

const APPROVALS = new Set<ApprovalStatus>(['pending', 'approved', 'rejected', 'not_required']);

/** `/tools?project=&approval=` — the project's tool catalog with an editor drawer. */
@Component({
  selector: 'mf-tools-page',
  imports: [
    RouterLink,
    ButtonComponent,
    IconComponent,
    PageHeaderComponent,
    ProjectRequiredComponent,
    ToolListComponent,
  ],
  template: `
    <div class="mf-page">
      <mf-page-header
        title="Tool Registry"
        icon="wrench"
        description="Every tool in the project with its operation, approval and handler. Tools are what AI clients can call through your MCP server."
      >
        @if (projectId(); as id) {
          <a
            headerActions
            mfButton
            size="sm"
            variant="ghost"
            icon="blocks"
            [routerLink]="['/projects', id, 'builder', 'tools']"
            >Open in builder</a
          >
        }
      </mf-page-header>

      @if (projectId(); as id) {
        <aside class="mt-5 grid gap-3 sm:grid-cols-3" aria-label="How approvals work">
          <div
            class="flex items-start gap-2.5 rounded-lg border border-line bg-surface px-3 py-2.5"
          >
            <mf-icon name="eye" class="mt-0.5 size-4 shrink-0 text-info" />
            <p class="text-xs leading-relaxed text-fg-muted">
              <strong class="font-medium text-fg">Read</strong> tools are exposed as soon as they’re
              enabled.
            </p>
          </div>
          <div
            class="flex items-start gap-2.5 rounded-lg border border-line bg-surface px-3 py-2.5"
          >
            <mf-icon name="pencil" class="mt-0.5 size-4 shrink-0 text-warning" />
            <p class="text-xs leading-relaxed text-fg-muted">
              <strong class="font-medium text-fg">Write</strong> and
              <strong class="font-medium text-fg">destructive</strong> tools wait for an admin’s
              approval.
            </p>
          </div>
          <div
            class="flex items-start gap-2.5 rounded-lg border border-line bg-surface px-3 py-2.5"
          >
            <mf-icon name="rotate-ccw" class="mt-0.5 size-4 shrink-0 text-fg-subtle" />
            <p class="text-xs leading-relaxed text-fg-muted">
              Changing an approved write tool’s handler, input or access sends it back for approval.
            </p>
          </div>
        </aside>
        <div class="mt-5">
          <mf-tool-list
            [projectId]="id"
            [initialApproval]="approvalFilter()"
            (open)="edit($event)"
            (test)="edit($event, 'test')"
            (create)="create()"
          />
        </div>
      } @else {
        <div class="mt-6">
          <mf-project-required
            description="The registry lists the tools of one project. Pick the project to review."
          />
        </div>
      }
    </div>
  `,
})
export class ToolsPage {
  private readonly context = inject(ProjectContextService);
  private readonly dialogs = inject(DialogService);

  readonly project = input<string | undefined>();
  readonly approval = input<string | undefined>();

  private readonly list = viewChild(ToolListComponent);
  protected readonly projectId = computed(() => this.project() ?? this.context.projectId());
  protected readonly approvalFilter = computed<ApprovalFilter>(() => {
    const value = this.approval() as ApprovalStatus | undefined;
    return value && APPROVALS.has(value) ? value : '';
  });

  protected edit(tool: Tool, tab?: ToolEditorTab): void {
    void this.openDrawer(tool.id, tab);
  }

  protected create(): void {
    void this.openDrawer(null);
  }

  private async openDrawer(toolId: string | null, initialTab?: ToolEditorTab): Promise<void> {
    const projectId = this.projectId();
    if (!projectId) return;
    const ref = this.dialogs.drawer<boolean, ToolEditorDrawerData, ToolEditorDrawerComponent>(
      ToolEditorDrawerComponent,
      {
        width: 'min(1080px, 100vw)',
        data: { projectId, toolId, initialTab },
      },
    );
    if (await firstValueFrom(ref.closed)) {
      this.list()?.reload();
      this.context.reload();
    }
  }
}
