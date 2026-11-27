import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, inject, signal } from '@angular/core';
import { ApiError } from '../../../core/api/api-error';
import { VersionsApi } from '../../../core/api/versions.api';
import type { ServerVersion } from '../../../core/models/api';
import { ToastService } from '../../../core/notify/toast.service';
import { ButtonComponent } from '../../../shared/ui/button';
import { CalloutComponent } from '../../../shared/ui/card';
import { DialogLayoutComponent } from '../../../shared/ui/dialog/dialog-layout';
import { TextareaComponent } from '../../../shared/ui/form/textarea';

export interface ReviewDialogData {
  projectId: string;
  version: ServerVersion;
  decision: 'approve' | 'reject';
}

@Component({
  selector: 'mf-version-review-dialog',
  imports: [ButtonComponent, CalloutComponent, DialogLayoutComponent, TextareaComponent],
  template: `
    <mf-dialog [title]="(approving ? 'Approve ' : 'Reject ') + 'version ' + data.version.semver">
      <p class="text-[13px] leading-relaxed text-fg-muted">
        @if (approving) {
          Approval confirms you reviewed the generated code and its
          {{ data.version.toolCount }} tools. Approved versions can be deployed and pushed to
          GitHub. The previously approved version becomes superseded.
        } @else {
          Rejected versions can still be inspected but never deployed. Leave a note so the author
          knows what to change.
        }
      </p>
      @if (approving && data.version.lintSummary.warnings) {
        <mf-callout tone="warning" class="mt-3"
          >This version has {{ data.version.lintSummary.warnings }} lint
          {{ data.version.lintSummary.warnings === 1 ? 'warning' : 'warnings' }}.</mf-callout
        >
      }
      @if (error(); as e) {
        <mf-callout tone="danger" [title]="e.title" class="mt-3">{{ e.detail }}</mf-callout>
      }
      <mf-textarea
        class="mt-4 block"
        [label]="approving ? 'Note' : 'Reason'"
        [optional]="approving"
        [rows]="3"
        [(value)]="note"
        [placeholder]="
          approving
            ? 'Reviewed SQL handlers and scopes.'
            : 'create_booking must validate the end date.'
        "
      />
      <ng-container dialogFooter>
        <button mfButton variant="ghost" type="button" (click)="ref.close()">Cancel</button>
        <button
          mfButton
          [variant]="approving ? 'primary' : 'danger'"
          [icon]="approving ? 'badge-check' : 'ban'"
          type="button"
          [loading]="busy()"
          (click)="submit()"
          data-testid="confirm-review"
        >
          {{ approving ? 'Approve version' : 'Reject version' }}
        </button>
      </ng-container>
    </mf-dialog>
  `,
})
export class VersionReviewDialogComponent {
  protected readonly data = inject<ReviewDialogData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<ServerVersion>>(DialogRef);
  private readonly api = inject(VersionsApi);
  private readonly toast = inject(ToastService);

  protected readonly approving = this.data.decision === 'approve';
  protected readonly note = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<ApiError | null>(null);

  protected submit(): void {
    const { projectId, version } = this.data;
    const note = this.note().trim() || undefined;
    this.busy.set(true);
    this.error.set(null);
    const request = this.approving
      ? this.api.approve(projectId, version.id, note)
      : this.api.reject(projectId, version.id, note);
    request.subscribe({
      next: (updated) => {
        this.busy.set(false);
        this.toast.success(
          this.approving
            ? `Version ${updated.semver} approved`
            : `Version ${updated.semver} rejected`,
        );
        this.ref.close(updated);
      },
      error: (err: unknown) => {
        this.busy.set(false);
        this.error.set(ApiError.from(err));
      },
    });
  }
}
