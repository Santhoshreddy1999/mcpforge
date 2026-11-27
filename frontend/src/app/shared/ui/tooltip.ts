import { Overlay, OverlayRef } from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';
import { Component, Directive, ElementRef, OnDestroy, inject, input } from '@angular/core';

let nextId = 0;

@Component({
  selector: 'mf-tooltip-panel',
  host: {
    role: 'tooltip',
    '[id]': 'id',
    class:
      'pointer-events-none block max-w-72 rounded-md border border-line bg-overlay px-2 py-1 text-xs leading-snug text-fg shadow-pop animate-fade-in',
  },
  template: `{{ text }}`,
})
export class TooltipPanelComponent {
  id = '';
  text = '';
}

export type TooltipPosition = 'top' | 'bottom' | 'left' | 'right';

/** Accessible hover/focus tooltip rendered in a CDK overlay. */
@Directive({
  selector: '[mfTooltip]',
  host: {
    '(mouseenter)': 'scheduleShow()',
    '(mouseleave)': 'hide()',
    '(focusin)': 'scheduleShow()',
    '(focusout)': 'hide()',
    '(keydown.escape)': 'hide()',
    '(click)': 'hide()',
  },
})
export class TooltipDirective implements OnDestroy {
  readonly mfTooltip = input<string | null | undefined>('');
  readonly mfTooltipPosition = input<TooltipPosition>('top');

  private readonly overlay = inject(Overlay);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private overlayRef: OverlayRef | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly id = `mf-tooltip-${nextId++}`;

  scheduleShow(): void {
    if (!this.mfTooltip()) return;
    this.clearTimer();
    this.timer = setTimeout(() => this.show(), 350);
  }

  hide(): void {
    this.clearTimer();
    if (this.overlayRef?.hasAttached()) {
      this.overlayRef.detach();
      this.host.nativeElement.removeAttribute('aria-describedby');
    }
  }

  ngOnDestroy(): void {
    this.clearTimer();
    this.overlayRef?.dispose();
  }

  private show(): void {
    const text = this.mfTooltip();
    if (!text || !this.host.nativeElement.isConnected) return;
    this.overlayRef ??= this.overlay.create({
      positionStrategy: this.overlay
        .position()
        .flexibleConnectedTo(this.host)
        .withPositions(positionsFor(this.mfTooltipPosition()))
        .withPush(true)
        .withViewportMargin(8),
      scrollStrategy: this.overlay.scrollStrategies.close(),
    });
    if (this.overlayRef.hasAttached()) return;
    const ref = this.overlayRef.attach(new ComponentPortal(TooltipPanelComponent));
    ref.instance.id = this.id;
    ref.instance.text = text;
    ref.changeDetectorRef.detectChanges();
    this.host.nativeElement.setAttribute('aria-describedby', this.id);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

function positionsFor(position: TooltipPosition) {
  const top = {
    originX: 'center',
    originY: 'top',
    overlayX: 'center',
    overlayY: 'bottom',
    offsetY: -6,
  } as const;
  const bottom = {
    originX: 'center',
    originY: 'bottom',
    overlayX: 'center',
    overlayY: 'top',
    offsetY: 6,
  } as const;
  const left = {
    originX: 'start',
    originY: 'center',
    overlayX: 'end',
    overlayY: 'center',
    offsetX: -6,
  } as const;
  const right = {
    originX: 'end',
    originY: 'center',
    overlayX: 'start',
    overlayY: 'center',
    offsetX: 6,
  } as const;
  switch (position) {
    case 'bottom':
      return [bottom, top];
    case 'left':
      return [left, right, top];
    case 'right':
      return [right, left, top];
    default:
      return [top, bottom];
  }
}
