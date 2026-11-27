import { Component, input } from '@angular/core';
import { CopyButtonComponent } from './copy-button';

/** Definition list container; use `mf-kv` items inside. */
@Component({
  selector: 'mf-kv-list',
  host: {
    role: 'list',
    '[class]': "columns() === 2 ? 'grid gap-x-6 gap-y-3 sm:grid-cols-2' : 'grid gap-y-3'",
  },
  template: `<ng-content />`,
})
export class KeyValueListComponent {
  readonly columns = input<1 | 2>(1);
}

@Component({
  selector: 'mf-kv',
  imports: [CopyButtonComponent],
  host: {
    role: 'listitem',
    class: 'flex min-w-0 flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-4',
  },
  template: `
    <span class="w-36 shrink-0 text-xs text-fg-subtle">{{ label() }}</span>
    <span
      class="flex min-w-0 flex-1 items-center gap-1.5 text-fg"
      [class]="mono() ? 'font-mono text-xs' : 'text-[13px]'"
    >
      <span class="min-w-0 break-words"><ng-content /></span>
      @if (copy()) {
        <mf-copy-button [text]="copy()!" size="xs" />
      }
    </span>
  `,
})
export class KeyValueComponent {
  readonly label = input.required<string>();
  readonly mono = input(false);
  readonly copy = input<string | null>(null);
}
