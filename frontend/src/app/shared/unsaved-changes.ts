import { inject } from '@angular/core';
import type { CanDeactivateFn } from '@angular/router';
import { ConfirmService } from './ui/dialog/confirm';

export interface HasUnsavedChanges {
  hasUnsavedChanges(): boolean;
}

export const DISCARD_CHANGES = {
  title: 'Discard unsaved changes?',
  message: 'You have edits that haven’t been saved. Leaving now throws them away.',
  confirmLabel: 'Discard changes',
  cancelLabel: 'Keep editing',
  tone: 'danger',
} as const;

export const unsavedChangesGuard: CanDeactivateFn<HasUnsavedChanges> = (component) => {
  if (!component?.hasUnsavedChanges()) return true;
  return inject(ConfirmService).confirm({ ...DISCARD_CHANGES });
};

/** `beforeunload` handler body: asks the browser to confirm closing the tab. */
export function warnOnUnload(event: BeforeUnloadEvent, dirty: boolean): void {
  if (!dirty) return;
  event.preventDefault();
  event.returnValue = '';
}
