import { Component, computed, input } from '@angular/core';
import type { Tone } from '../../core/util/status';
import { IconComponent } from './icon/icon';
import type { IconName } from './icon/icons';

const TONES: Record<Tone, string> = {
  neutral: 'border-line bg-elevated text-fg-muted',
  accent: 'border-accent/30 bg-accent/12 text-accent-text',
  success: 'border-success/25 bg-success/10 text-success',
  warning: 'border-warning/25 bg-warning/10 text-warning',
  danger: 'border-danger/25 bg-danger/10 text-danger',
  info: 'border-info/25 bg-info/10 text-info',
};

const DOTS: Record<Tone, string> = {
  neutral: 'bg-fg-subtle',
  accent: 'bg-accent',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
};

@Component({
  selector: 'mf-badge',
  imports: [IconComponent],
  host: { '[class]': 'classes()' },
  template: `
    @if (dot()) {
      <span
        class="size-1.5 rounded-full"
        [class]="dotClass()"
        [class.animate-pulse-soft]="pulse()"
      ></span>
    }
    @if (icon(); as name) {
      <mf-icon [name]="name" class="size-3" />
    }
    <ng-content />
  `,
})
export class BadgeComponent {
  readonly tone = input<Tone>('neutral');
  readonly size = input<'sm' | 'md'>('sm');
  readonly dot = input(false);
  readonly pulse = input(false);
  readonly icon = input<IconName | null>(null);
  readonly mono = input(false);

  protected readonly dotClass = computed(() => DOTS[this.tone()]);
  protected readonly classes = computed(() => {
    const size = this.size() === 'sm' ? 'h-5 px-1.5 text-2xs' : 'h-6 px-2 text-xs';
    return `inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-sm border font-medium ${size} ${TONES[this.tone()]}${
      this.mono() ? ' font-mono' : ''
    }`;
  });
}

@Component({
  selector: 'mf-status-dot',
  host: {
    class: 'relative inline-flex size-2 shrink-0',
    role: 'img',
    '[attr.aria-label]': 'label()',
  },
  template: `
    @if (pulse()) {
      <span
        class="absolute inset-0 animate-ping rounded-full opacity-60"
        [class]="dotClass()"
      ></span>
    }
    <span class="relative inline-flex size-2 rounded-full" [class]="dotClass()"></span>
  `,
})
export class StatusDotComponent {
  readonly tone = input<Tone>('neutral');
  readonly pulse = input(false);
  readonly label = input<string | null>(null);

  protected readonly dotClass = computed(() => DOTS[this.tone()]);
}
