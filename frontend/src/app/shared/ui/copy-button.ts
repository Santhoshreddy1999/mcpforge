import { Clipboard } from '@angular/cdk/clipboard';
import { Component, inject, input, output, signal } from '@angular/core';
import { IconComponent } from './icon/icon';
import { TooltipDirective } from './tooltip';

@Component({
  selector: 'mf-copy-button',
  imports: [IconComponent, TooltipDirective],
  template: `
    <button
      type="button"
      [class]="
        (size() === 'xs' ? 'size-6' : 'size-7') +
        ' inline-flex items-center justify-center rounded-md text-fg-subtle transition-colors duration-150 hover:bg-elevated hover:text-fg'
      "
      [mfTooltip]="copied() ? 'Copied' : label()"
      [attr.aria-label]="label()"
      (click)="copy($event)"
    >
      <mf-icon
        [name]="copied() ? 'check' : 'copy'"
        [class]="size() === 'xs' ? 'size-3' : 'size-3.5'"
        [class.text-success]="copied()"
      />
    </button>
    <span class="sr-only" aria-live="polite">{{ copied() ? 'Copied to clipboard' : '' }}</span>
  `,
})
export class CopyButtonComponent {
  readonly text = input.required<string>();
  readonly label = input('Copy');
  readonly size = input<'xs' | 'sm'>('sm');
  readonly didCopy = output<void>();

  private readonly clipboard = inject(Clipboard);
  protected readonly copied = signal(false);
  private timer: ReturnType<typeof setTimeout> | null = null;

  copy(event: Event): void {
    event.stopPropagation();
    if (!this.clipboard.copy(this.text())) return;
    this.copied.set(true);
    this.didCopy.emit();
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.copied.set(false), 1600);
  }
}
