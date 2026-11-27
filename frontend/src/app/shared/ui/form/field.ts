import { Component, input } from '@angular/core';

let nextFieldId = 0;

export function uniqueId(prefix: string): string {
  return `${prefix}-${nextFieldId++}`;
}

/** Label + hint/error chrome shared by form controls. */
@Component({
  selector: 'mf-field-label',
  template: `
    <label [attr.for]="for()" class="mf-label flex items-center gap-1">
      <ng-content />
      @if (required()) {
        <span class="text-danger" aria-hidden="true">*</span>
      }
      @if (optional()) {
        <span class="font-normal text-fg-subtle">(optional)</span>
      }
    </label>
  `,
})
export class FieldLabelComponent {
  readonly for = input<string | null>(null);
  readonly required = input(false);
  readonly optional = input(false);
}

@Component({
  selector: 'mf-field-message',
  template: `
    @if (error()) {
      <p [id]="errorId()" class="mf-field-error" role="alert">{{ error() }}</p>
    } @else if (hint()) {
      <p [id]="hintId()" class="mf-hint">{{ hint() }}</p>
    }
  `,
})
export class FieldMessageComponent {
  readonly error = input<string | null | undefined>(null);
  readonly hint = input<string | null | undefined>(null);
  readonly errorId = input('');
  readonly hintId = input('');
}

export function describedBy(id: string, error: unknown, hint: unknown): string | null {
  if (error) return `${id}-error`;
  if (hint) return `${id}-hint`;
  return null;
}
