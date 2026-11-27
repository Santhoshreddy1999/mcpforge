import { Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import type { Tool } from '../../../core/models/api';
import type { ApprovalStatus } from '../../../core/models/manifest';
import { ToolListComponent, type ApprovalFilter } from '../../tools/tool-list';

const APPROVALS = new Set<ApprovalStatus>(['pending', 'approved', 'rejected', 'not_required']);

@Component({
  selector: 'mf-builder-tools-tab',
  imports: [ToolListComponent],
  template: `
    <mf-tool-list
      [projectId]="projectId()"
      [initialApproval]="approvalFilter()"
      (open)="edit($event)"
      (test)="edit($event, 'test')"
      (create)="create()"
    />
  `,
})
export class BuilderToolsTab {
  private readonly router = inject(Router);

  readonly projectId = input.required<string>();
  readonly approval = input<string | undefined>(undefined);

  protected readonly approvalFilter = computed<ApprovalFilter>(() => {
    const value = this.approval() as ApprovalStatus | undefined;
    return value && APPROVALS.has(value) ? value : '';
  });

  protected edit(tool: Tool, tab?: string): void {
    void this.router.navigate(['/projects', this.projectId(), 'builder', 'tools', tool.id], {
      queryParams: tab ? { tab } : {},
    });
  }

  protected create(): void {
    void this.router.navigate(['/projects', this.projectId(), 'builder', 'tools', 'new']);
  }
}
