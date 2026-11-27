import { Component, computed, inject, input, output, signal } from '@angular/core';
import { ToolsApi } from '../../../core/api/tools.api';
import type { Tool } from '../../../core/models/api';
import { ToastService } from '../../../core/notify/toast.service';
import { formatDateTime } from '../../../core/util/format';
import { ButtonComponent } from '../../../shared/ui/button';
import { TextareaComponent } from '../../../shared/ui/form/textarea';
import { IconComponent } from '../../../shared/ui/icon/icon';

/**
 * Approval status of a write/destructive tool. Unapproved write tools are left out of generated
 * servers; only admins (signed in, not via API key) can approve or reject.
 */
@Component({
  selector: 'mf-tool-approval',
  imports: [ButtonComponent, TextareaComponent, IconComponent],
  host: { class: 'block' },
  template: `
    @let t = tool();
    @let status = t.approval.status;
    <div
      class="rounded-lg border p-4"
      [class]="
        status === 'approved'
          ? 'border-success/30 bg-success/5'
          : status === 'rejected'
            ? 'border-danger/30 bg-danger/5'
            : 'border-warning/30 bg-warning/5'
      "
      data-testid="tool-approval"
    >
      <div class="flex items-start gap-3">
        <span
          class="grid size-8 shrink-0 place-items-center rounded-full"
          [class]="
            status === 'approved'
              ? 'bg-success/15 text-success'
              : status === 'rejected'
                ? 'bg-danger/15 text-danger'
                : 'bg-warning/15 text-warning'
          "
        >
          <mf-icon
            [name]="
              status === 'approved'
                ? 'shield-check'
                : status === 'rejected'
                  ? 'shield-x'
                  : 'shield-alert'
            "
            class="size-4"
          />
        </span>
        <div class="min-w-0 flex-1">
          <p class="text-[13px] font-semibold text-fg">
            @switch (status) {
              @case ('approved') {
                Approved for generated servers
              }
              @case ('rejected') {
                Rejected — excluded from generated servers
              }
              @default {
                Waiting for approval
              }
            }
          </p>
          <p class="mt-0.5 text-xs leading-relaxed text-fg-muted">
            @if (status === 'approved' && t.approval.approvedBy) {
              {{ t.approval.approvedBy.displayName }} · {{ dateTime(t.approval.approvedAt) }}
            } @else if (status === 'pending') {
              This tool
              {{ t.operation === 'destructive' ? 'deletes or irreversibly changes' : 'changes' }}
              data, so an admin has to approve it before it is included in generated code.
            } @else if (status === 'rejected') {
              Edit the tool and ask an admin to review it again.
            }
          </p>
          @if (t.approval.note) {
            <blockquote
              class="mt-2 border-l-2 border-line-strong pl-2 text-xs text-fg-muted italic"
            >
              “{{ t.approval.note }}”
            </blockquote>
          }
        </div>
      </div>

      @if (canApprove() && status !== 'approved') {
        <div class="mt-3 space-y-2 border-t border-line pt-3">
          <mf-textarea
            [rows]="2"
            [(value)]="note"
            ariaLabel="Approval note"
            placeholder="Note for the audit log (optional)"
          />
          <div class="flex flex-wrap items-center justify-end gap-2">
            @if (dirty()) {
              <span class="mr-auto text-xs text-warning">Save your changes before reviewing.</span>
            }
            @if (status !== 'rejected') {
              <button
                mfButton
                size="sm"
                variant="ghost"
                icon="ban"
                [disabled]="dirty() || busy()"
                [loading]="busy() === 'reject'"
                (click)="decide('reject')"
              >
                Reject
              </button>
            }
            <button
              mfButton
              size="sm"
              variant="primary"
              icon="badge-check"
              [disabled]="dirty() || busy()"
              [loading]="busy() === 'approve'"
              (click)="decide('approve')"
              data-testid="approve-tool"
            >
              Approve
            </button>
          </div>
        </div>
      } @else if (canApprove() && status === 'approved') {
        <div class="mt-3 flex justify-end border-t border-line pt-3">
          <button
            mfButton
            size="sm"
            variant="ghost"
            icon="ban"
            [disabled]="dirty() || busy()"
            [loading]="busy() === 'reject'"
            (click)="decide('reject')"
          >
            Revoke approval
          </button>
        </div>
      } @else if (!canApprove() && status === 'pending') {
        <p class="mt-3 border-t border-line pt-3 text-xs text-fg-subtle">
          Only project admins can approve tools.
        </p>
      }
    </div>
  `,
})
export class ToolApprovalComponent {
  private readonly api = inject(ToolsApi);
  private readonly toast = inject(ToastService);

  readonly projectId = input.required<string>();
  readonly tool = input.required<Tool>();
  readonly canApprove = input(false);
  readonly dirty = input(false);
  readonly changed = output<Tool>();

  protected readonly note = signal('');
  protected readonly busy = signal<'approve' | 'reject' | null>(null);
  protected readonly dateTime = formatDateTime;
  protected readonly needsApproval = computed(() => this.tool().operation !== 'read');

  protected decide(decision: 'approve' | 'reject'): void {
    const t = this.tool();
    this.busy.set(decision);
    const request =
      decision === 'approve'
        ? this.api.approve(this.projectId(), t.id, this.note().trim())
        : this.api.reject(this.projectId(), t.id, this.note().trim());
    request.subscribe({
      next: (updated) => {
        this.busy.set(null);
        this.note.set('');
        this.toast.success(
          decision === 'approve' ? `${t.name} approved` : `${t.name} rejected`,
          decision === 'approve'
            ? 'It will be included the next time you generate a version.'
            : undefined,
        );
        this.changed.emit(updated);
      },
      error: () => this.busy.set(null),
    });
  }
}
