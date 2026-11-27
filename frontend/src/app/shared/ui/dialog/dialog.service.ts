import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { Overlay } from '@angular/cdk/overlay';
import type { ComponentType } from '@angular/cdk/portal';
import { Injectable, inject } from '@angular/core';

export interface OpenDialogOptions<D> {
  data?: D;
  width?: string;
  disableClose?: boolean;
  ariaLabel?: string;
}

@Injectable({ providedIn: 'root' })
export class DialogService {
  private readonly dialog = inject(Dialog);
  private readonly overlay = inject(Overlay);

  open<R = unknown, D = unknown, C = unknown>(
    component: ComponentType<C>,
    options: OpenDialogOptions<D> = {},
  ): DialogRef<R, C> {
    return this.dialog.open<R, D, C>(component, {
      data: options.data,
      width: options.width ?? '560px',
      maxWidth: 'calc(100vw - 1.5rem)',
      panelClass: 'mf-dialog-pane',
      backdropClass: 'mf-backdrop',
      disableClose: options.disableClose ?? false,
      ariaLabel: options.ariaLabel,
      autoFocus: 'first-tabbable',
      restoreFocus: true,
    });
  }

  /** Opens a component as a right-hand side drawer (full height). */
  drawer<R = unknown, D = unknown, C = unknown>(
    component: ComponentType<C>,
    options: OpenDialogOptions<D> = {},
  ): DialogRef<R, C> {
    return this.dialog.open<R, D, C>(component, {
      data: options.data,
      width: options.width ?? '640px',
      maxWidth: '100vw',
      height: '100dvh',
      panelClass: 'mf-drawer-pane',
      backdropClass: 'mf-backdrop',
      positionStrategy: this.overlay.position().global().right('0').top('0'),
      disableClose: options.disableClose ?? false,
      ariaLabel: options.ariaLabel,
      autoFocus: 'first-tabbable',
      restoreFocus: true,
    });
  }

  closeAll(): void {
    this.dialog.closeAll();
  }
}
