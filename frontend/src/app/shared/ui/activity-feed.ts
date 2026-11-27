import { Component, computed, input } from '@angular/core';
import type { AuditEvent } from '../../core/models/api';
import { describeActivity, type ActivityTone } from '../../core/util/audit-labels';
import { formatDateTime, formatRelative } from '../../core/util/format';
import { IconComponent } from './icon/icon';

const TONE: Record<ActivityTone, string> = {
  neutral: 'text-fg-muted',
  accent: 'text-accent-text',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
};

@Component({
  selector: 'mf-activity-feed',
  imports: [IconComponent],
  template: `
    <ol class="relative space-y-0.5">
      @for (item of items(); track item.event.id) {
        <li class="relative flex gap-3 rounded-md px-1 py-2">
          <span
            class="relative z-10 mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border border-line bg-elevated"
          >
            <mf-icon [name]="item.label.icon" class="size-3" [class]="tone(item.label.tone)" />
          </span>
          <div class="min-w-0 flex-1 text-[13px] leading-snug">
            <p class="text-fg-muted">
              <span class="font-medium text-fg">{{ item.label.actor }}</span>
              {{ item.label.verb }}
              @if (item.label.target) {
                <span class="font-medium text-fg">{{ item.label.target }}</span>
              }
              @if (showProject() && item.event.projectName) {
                <span class="text-fg-subtle"> in {{ item.event.projectName }}</span>
              }
            </p>
            <p class="mt-0.5 text-2xs text-fg-subtle" [attr.title]="absolute(item.event.createdAt)">
              {{ relative(item.event.createdAt) }}
              @if (item.event.outcome !== 'SUCCESS') {
                ·
                <span class="text-danger">{{
                  item.event.outcome === 'DENIED' ? 'denied' : 'failed'
                }}</span>
              }
            </p>
          </div>
        </li>
      }
    </ol>
  `,
})
export class ActivityFeedComponent {
  readonly events = input.required<AuditEvent[]>();
  readonly showProject = input(true);

  protected readonly items = computed(() =>
    this.events().map((event) => ({ event, label: describeActivity(event) })),
  );

  protected tone(tone: ActivityTone): string {
    return TONE[tone];
  }

  protected relative(iso: string): string {
    return formatRelative(iso);
  }

  protected absolute(iso: string): string {
    return formatDateTime(iso);
  }
}
