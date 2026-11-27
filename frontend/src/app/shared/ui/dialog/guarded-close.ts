import { DialogRef } from '@angular/cdk/dialog';
import { DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs';
import { DISCARD_CHANGES } from '../../unsaved-changes';
import { ConfirmService } from './confirm';

/**
 * Routes backdrop clicks and Escape through `isDirty` so a dialog with edits asks before it
 * closes. Call from a dialog component's constructor; returns the guarded close function.
 */
export function guardDialogClose(isDirty: () => boolean): () => Promise<boolean> {
  const ref = inject(DialogRef);
  const confirm = inject(ConfirmService);
  const destroyRef = inject(DestroyRef);
  ref.disableClose = true;

  const canClose = async (): Promise<boolean> =>
    !isDirty() || confirm.confirm({ ...DISCARD_CHANGES });
  const request = async (): Promise<boolean> => {
    if (!(await canClose())) return false;
    ref.close();
    return true;
  };

  ref.backdropClick.pipe(takeUntilDestroyed(destroyRef)).subscribe(() => void request());
  ref.keydownEvents
    .pipe(
      filter((event) => event.key === 'Escape' && !event.defaultPrevented),
      takeUntilDestroyed(destroyRef),
    )
    .subscribe((event) => {
      event.preventDefault();
      void request();
    });
  return canClose;
}
