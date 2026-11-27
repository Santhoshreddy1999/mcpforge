import { Component, input } from '@angular/core';
import type { WorkflowStep } from '../../core/models/api';
import { humanize } from '../../core/util/status';
import { IconComponent } from '../ui/icon/icon';
import type { IconName } from '../ui/icon/icons';

const STATUS: Record<WorkflowStep['status'], { icon: IconName; cls: string; label: string }> = {
  ok: { icon: 'circle-check', cls: 'text-success', label: 'Done' },
  repaired: { icon: 'wrench', cls: 'text-warning', label: 'Repaired' },
  failed: { icon: 'circle-x', cls: 'text-danger', label: 'Failed' },
  skipped: { icon: 'circle-minus', cls: 'text-fg-subtle', label: 'Skipped' },
};

/** The AI generation pipeline (plan → draft → validate → repair …) as a compact timeline. */
@Component({
  selector: 'mf-workflow-steps',
  imports: [IconComponent],
  template: `
    <ol class="space-y-0" data-testid="workflow-steps">
      @for (step of steps(); track $index; let last = $last) {
        @let s = status(step.status);
        <li class="relative flex gap-3 pb-3">
          @if (!last) {
            <span class="absolute top-5 bottom-0 left-[7px] w-px bg-line" aria-hidden="true"></span>
          }
          <mf-icon [name]="s.icon" class="relative mt-0.5 size-4 bg-surface" [class]="s.cls" />
          <div class="min-w-0 flex-1">
            <p class="text-[13px] font-medium text-fg">
              {{ label(step.node) }}
              <span class="ml-1 text-2xs font-normal" [class]="s.cls">{{ s.label }}</span>
            </p>
            @if (step.detail) {
              <p class="mt-0.5 text-xs leading-relaxed text-fg-muted">{{ step.detail }}</p>
            }
          </div>
        </li>
      }
    </ol>
  `,
})
export class WorkflowStepsComponent {
  readonly steps = input.required<WorkflowStep[]>();

  protected status(status: WorkflowStep['status']) {
    return STATUS[status] ?? STATUS.ok;
  }

  protected label(node: string): string {
    return humanize(node);
  }
}
