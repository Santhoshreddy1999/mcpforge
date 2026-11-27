import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ButtonComponent } from '../button';
import { CalloutComponent } from '../card';
import { InputComponent } from '../form/input';
import { DialogLayoutComponent } from './dialog-layout';
import { DialogService } from './dialog.service';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  /** When set, the user must type this exact text to enable the confirm button. */
  typedConfirmation?: string;
  /** Extra consequences listed below the message. */
  details?: string[];
  warning?: string;
}

@Component({
  selector: 'mf-confirm-dialog',
  imports: [DialogLayoutComponent, ButtonComponent, InputComponent, CalloutComponent],
  template: `
    <mf-dialog [title]="data.title">
      <p class="text-[13px] leading-relaxed text-fg-muted">{{ data.message }}</p>
      @if (data.details?.length) {
        <ul class="mt-3 list-disc space-y-1 pl-5 text-[13px] text-fg-muted">
          @for (item of data.details; track $index) {
            <li>{{ item }}</li>
          }
        </ul>
      }
      @if (data.warning) {
        <mf-callout tone="warning" class="mt-4">{{ data.warning }}</mf-callout>
      }
      @if (data.typedConfirmation) {
        <div class="mt-4">
          <p class="mb-2 text-[13px] text-fg-muted">
            Type
            <code
              class="rounded-xs border border-line bg-elevated px-1 py-px font-mono text-xs text-fg"
              >{{ data.typedConfirmation }}</code
            >
            to confirm.
          </p>
          <mf-input
            [(value)]="typed"
            [ariaLabel]="'Type ' + data.typedConfirmation + ' to confirm'"
            [mono]="true"
            autocomplete="off"
            (enter)="confirm()"
          />
        </div>
      }
      <ng-container dialogFooter>
        <button mfButton variant="ghost" type="button" (click)="ref.close(false)">
          {{ data.cancelLabel ?? 'Cancel' }}
        </button>
        <button
          mfButton
          [variant]="data.tone === 'danger' ? 'danger' : 'primary'"
          type="button"
          [disabled]="!canConfirm()"
          (click)="confirm()"
        >
          {{ data.confirmLabel ?? 'Confirm' }}
        </button>
      </ng-container>
    </mf-dialog>
  `,
})
export class ConfirmDialogComponent {
  protected readonly data = inject<ConfirmOptions>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
  protected readonly typed = signal('');
  protected readonly canConfirm = computed(
    () => !this.data.typedConfirmation || this.typed().trim() === this.data.typedConfirmation,
  );

  confirm(): void {
    if (this.canConfirm()) this.ref.close(true);
  }
}

@Injectable({ providedIn: 'root' })
export class ConfirmService {
  private readonly dialogs = inject(DialogService);

  async confirm(options: ConfirmOptions): Promise<boolean> {
    const ref = this.dialogs.open<boolean, ConfirmOptions, ConfirmDialogComponent>(
      ConfirmDialogComponent,
      {
        data: options,
        width: '460px',
      },
    );
    return (await firstValueFrom(ref.closed)) === true;
  }
}
