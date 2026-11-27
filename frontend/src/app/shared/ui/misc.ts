import { Component, computed, input } from '@angular/core';
import { initialsOf } from '../../core/auth/session.service';

@Component({
  selector: 'mf-kbd',
  host: {
    class:
      'inline-flex h-5 min-w-5 items-center justify-center rounded-xs border border-line bg-elevated px-1 font-mono text-2xs font-medium text-fg-muted shadow-[inset_0_-1px_0_var(--mf-line)]',
  },
  template: `<ng-content />`,
})
export class KbdComponent {}

@Component({
  selector: 'mf-avatar',
  host: {
    '[class]': 'classes()',
    '[style.background-color]': 'background()',
    '[attr.aria-label]': 'name()',
    role: 'img',
  },
  template: `{{ initials() }}`,
})
export class AvatarComponent {
  readonly name = input('');
  readonly size = input<'xs' | 'sm' | 'md'>('sm');

  protected readonly initials = computed(() => initialsOf(this.name()));
  protected readonly background = computed(() => {
    const hue = [...this.name()].reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 360, 7);
    return `hsl(${hue} 42% 42%)`;
  });
  protected readonly classes = computed(() => {
    const size = { xs: 'size-5 text-[9px]', sm: 'size-7 text-2xs', md: 'size-9 text-xs' }[
      this.size()
    ];
    return `inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold text-white ${size}`;
  });
}

@Component({
  selector: 'mf-skeleton',
  host: { class: 'mf-skeleton block', 'aria-hidden': 'true' },
  template: ``,
})
export class SkeletonComponent {}

/** Several skeleton lines of decreasing width, used as a text placeholder. */
@Component({
  selector: 'mf-skeleton-text',
  host: { class: 'block space-y-2', 'aria-hidden': 'true' },
  template: `
    @for (w of widths(); track $index) {
      <div class="mf-skeleton h-3" [style.width.%]="w"></div>
    }
  `,
})
export class SkeletonTextComponent {
  readonly lines = input(3);
  protected readonly widths = computed(() =>
    Array.from({ length: this.lines() }, (_, i) => (i === this.lines() - 1 ? 60 : 100 - i * 6)),
  );
}

@Component({
  selector: 'mf-divider',
  host: { class: 'block h-px w-full bg-line', role: 'separator' },
  template: ``,
})
export class DividerComponent {}
