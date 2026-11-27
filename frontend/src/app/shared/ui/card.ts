import { Component, computed, input } from '@angular/core';
import type { Tone } from '../../core/util/status';
import { IconComponent } from './icon/icon';
import type { IconName } from './icon/icons';

/**
 * Surface container. Project header actions with `[cardActions]` and a footer with
 * `[cardFooter]`.
 */
@Component({
  selector: 'mf-card',
  imports: [IconComponent],
  host: { class: 'mf-card flex flex-col min-w-0' },
  template: `
    @if (title()) {
      <header
        class="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3 sm:px-5"
      >
        <div class="flex min-w-0 items-start gap-2.5">
          @if (icon(); as name) {
            <span
              class="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md border border-line bg-elevated text-fg-muted"
            >
              <mf-icon [name]="name" class="size-3.5" />
            </span>
          }
          <div class="min-w-0">
            <h2 class="mf-panel-title truncate">{{ title() }}</h2>
            @if (description()) {
              <p class="mt-0.5 text-xs text-fg-subtle">{{ description() }}</p>
            }
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <ng-content select="[cardActions]" />
        </div>
      </header>
    }
    <div [class]="bodyClass()">
      <ng-content />
    </div>
    <ng-content select="[cardFooter]" />
  `,
})
export class CardComponent {
  readonly title = input<string | null>(null);
  readonly description = input<string | null>(null);
  readonly icon = input<IconName | null>(null);
  readonly padded = input(true);

  protected readonly bodyClass = computed(() =>
    this.padded() ? 'min-w-0 flex-1 p-4 sm:p-5' : 'min-w-0 flex-1',
  );
}

const CALLOUT_TONES: Record<Tone, { box: string; icon: string; name: IconName }> = {
  neutral: { box: 'border-line bg-elevated/60', icon: 'text-fg-muted', name: 'info' },
  accent: { box: 'border-accent/25 bg-accent/8', icon: 'text-accent-text', name: 'lightbulb' },
  info: { box: 'border-info/25 bg-info/8', icon: 'text-info', name: 'info' },
  success: { box: 'border-success/25 bg-success/8', icon: 'text-success', name: 'circle-check' },
  warning: { box: 'border-warning/30 bg-warning/8', icon: 'text-warning', name: 'triangle-alert' },
  danger: { box: 'border-danger/30 bg-danger/8', icon: 'text-danger', name: 'circle-alert' },
};

/** Inline notice used for explanations, warnings and read-only notices. */
@Component({
  selector: 'mf-callout',
  imports: [IconComponent],
  host: {
    '[class]': 'boxClass()',
    '[attr.role]': "tone() === 'danger' || tone() === 'warning' ? 'alert' : 'note'",
  },
  template: `
    <mf-icon [name]="icon() ?? style().name" class="mt-px size-4 shrink-0" [class]="style().icon" />
    <div class="min-w-0 flex-1 text-[13px] leading-relaxed text-fg-muted">
      @if (title()) {
        <p class="font-medium text-fg">{{ title() }}</p>
      }
      <div [class.mt-0.5]="!!title()"><ng-content /></div>
    </div>
    <ng-content select="[calloutActions]" />
  `,
})
export class CalloutComponent {
  readonly tone = input<Tone>('info');
  readonly title = input<string | null>(null);
  readonly icon = input<IconName | null>(null);

  protected readonly style = computed(() => CALLOUT_TONES[this.tone()]);
  protected readonly boxClass = computed(
    () => `flex items-start gap-3 rounded-lg border px-3.5 py-3 ${this.style().box}`,
  );
}
