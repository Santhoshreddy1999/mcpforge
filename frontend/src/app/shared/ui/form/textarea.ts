import { Component, computed, input, model, output } from '@angular/core';
import { FieldLabelComponent, FieldMessageComponent, describedBy, uniqueId } from './field';

@Component({
  selector: 'mf-textarea',
  imports: [FieldLabelComponent, FieldMessageComponent],
  host: { class: 'block min-w-0' },
  template: `
    @if (label()) {
      <mf-field-label [for]="id" [required]="required()" [optional]="optional()">{{
        label()
      }}</mf-field-label>
    }
    <textarea
      class="mf-input min-h-16 resize-y leading-relaxed"
      [class.mf-input-mono]="mono()"
      [id]="id"
      [rows]="rows()"
      [value]="value() ?? ''"
      [attr.placeholder]="placeholder()"
      [attr.maxlength]="maxlength()"
      [attr.spellcheck]="mono() ? false : null"
      [attr.aria-invalid]="error() ? true : null"
      [attr.aria-describedby]="describedBy()"
      [attr.aria-label]="label() ? null : ariaLabel()"
      [required]="required()"
      [disabled]="disabled()"
      [readOnly]="readonly()"
      (input)="onInput($event)"
      (blur)="blurred.emit()"
      (keydown)="onKeydown($event)"
    ></textarea>
    <div class="flex items-start justify-between gap-3">
      <mf-field-message
        class="min-w-0 flex-1"
        [error]="error()"
        [hint]="hint()"
        [errorId]="id + '-error'"
        [hintId]="id + '-hint'"
      />
      @if (maxlength()) {
        <span class="mt-1.5 shrink-0 text-2xs tabular-nums text-fg-subtle"
          >{{ (value() ?? '').length }}/{{ maxlength() }}</span
        >
      }
    </div>
  `,
})
export class TextareaComponent {
  readonly value = model<string>('');
  readonly label = input<string | null>(null);
  readonly ariaLabel = input<string | null>(null);
  readonly hint = input<string | null | undefined>(null);
  readonly error = input<string | null | undefined>(null);
  readonly placeholder = input<string | null>(null);
  readonly rows = input(3);
  readonly mono = input(false);
  readonly required = input(false);
  readonly optional = input(false);
  readonly disabled = input(false);
  readonly readonly = input(false);
  readonly maxlength = input<number | null>(null);

  readonly blurred = output<void>();
  /** Emitted on Ctrl/Cmd+Enter. */
  readonly ctrlEnter = output<void>();

  protected readonly id = uniqueId('mf-textarea');
  protected readonly describedBy = computed(() => describedBy(this.id, this.error(), this.hint()));

  protected onInput(event: Event): void {
    this.value.set((event.target as HTMLTextAreaElement).value);
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      this.ctrlEnter.emit();
    }
  }
}
