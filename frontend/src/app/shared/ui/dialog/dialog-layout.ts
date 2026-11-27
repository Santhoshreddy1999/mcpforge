import { DialogRef } from '@angular/cdk/dialog';
import { Component, ElementRef, afterNextRender, inject, input } from '@angular/core';
import { IconButtonComponent } from '../icon-button';
import { uniqueId } from '../form/field';

function labelContainer(host: HTMLElement, titleId: string): void {
  host.closest('[role="dialog"]')?.setAttribute('aria-labelledby', titleId);
}

/** Standard dialog chrome: title, scrollable body, `[dialogFooter]` actions. */
@Component({
  selector: 'mf-dialog',
  imports: [IconButtonComponent],
  host: { class: 'block' },
  template: `
    <div
      class="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-xl border border-line bg-overlay shadow-pop animate-scale-in"
    >
      <header class="flex items-start justify-between gap-4 px-5 pt-4 pb-3">
        <div class="min-w-0">
          <h2 [id]="titleId" class="text-[15px] font-semibold tracking-tight text-fg">
            {{ title() }}
          </h2>
          @if (description()) {
            <p class="mt-1 text-[13px] leading-relaxed text-fg-muted">{{ description() }}</p>
          }
        </div>
        @if (closable()) {
          <button
            mfIconButton
            icon="x"
            label="Close"
            size="sm"
            class="-mt-1 -mr-2"
            type="button"
            (click)="ref?.close()"
          ></button>
        }
      </header>
      <div class="min-h-0 flex-1 overflow-y-auto px-5 pt-1 pb-5">
        <ng-content />
      </div>
      <footer
        class="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface/50 px-5 py-3 empty:hidden"
      >
        <ng-content select="[dialogFooter]" />
      </footer>
    </div>
  `,
})
export class DialogLayoutComponent {
  readonly title = input.required<string>();
  readonly description = input<string | null>(null);
  readonly closable = input(true);

  protected readonly ref = inject(DialogRef, { optional: true });
  protected readonly titleId = uniqueId('mf-dialog-title');

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() => labelContainer(host, this.titleId));
  }
}

/** Full-height side panel chrome with sticky header and `[drawerFooter]`. */
@Component({
  selector: 'mf-drawer',
  imports: [IconButtonComponent],
  host: { class: 'block h-full' },
  template: `
    <div
      class="flex h-full flex-col border-l border-line bg-overlay shadow-pop animate-slide-in-right"
    >
      <header class="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
        <div class="min-w-0">
          <ng-content select="[drawerEyebrow]" />
          <h2 [id]="titleId" class="truncate text-[15px] font-semibold tracking-tight text-fg">
            {{ title() }}
          </h2>
          @if (description()) {
            <p class="mt-1 text-[13px] leading-relaxed text-fg-muted">{{ description() }}</p>
          }
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <ng-content select="[drawerActions]" />
          <button
            mfIconButton
            icon="x"
            label="Close"
            size="sm"
            type="button"
            (click)="requestClose()"
          ></button>
        </div>
      </header>
      <div class="min-h-0 flex-1 overflow-y-auto" [class.p-5]="padded()">
        <ng-content />
      </div>
      <footer
        class="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface/50 px-5 py-3 empty:hidden"
      >
        <ng-content select="[drawerFooter]" />
      </footer>
    </div>
  `,
})
export class DrawerLayoutComponent {
  readonly title = input.required<string>();
  readonly description = input<string | null>(null);
  readonly padded = input(true);
  /** Asked before the close button closes the drawer (e.g. to confirm discarding edits). */
  readonly canClose = input<(() => boolean | Promise<boolean>) | null>(null);

  protected readonly ref = inject(DialogRef, { optional: true });
  protected readonly titleId = uniqueId('mf-drawer-title');

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() => labelContainer(host, this.titleId));
  }

  protected async requestClose(): Promise<void> {
    const guard = this.canClose();
    if (guard && !(await guard())) return;
    this.ref?.close();
  }
}
