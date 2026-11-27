import { Component, computed, input, model } from '@angular/core';
import { FieldLabelComponent, FieldMessageComponent, describedBy, uniqueId } from './field';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
  group?: string;
}

/** Styled native `<select>`; keeps platform keyboard and mobile pickers. */
@Component({
  selector: 'mf-select',
  imports: [FieldLabelComponent, FieldMessageComponent],
  host: { class: 'block min-w-0' },
  template: `
    @if (label()) {
      <mf-field-label [for]="id" [required]="required()" [optional]="optional()">{{
        label()
      }}</mf-field-label>
    }
    <select
      class="mf-input"
      [class.h-8]="size() === 'sm'"
      [class.py-1]="size() === 'sm'"
      [class.text-xs]="size() === 'sm'"
      [id]="id"
      [attr.aria-invalid]="error() ? true : null"
      [attr.aria-describedby]="describedBy()"
      [attr.aria-label]="label() ? null : ariaLabel()"
      [required]="required()"
      [disabled]="disabled()"
      (change)="onChange($event)"
    >
      @if (placeholder() !== null) {
        <option value="" [selected]="!value()" [disabled]="required()">{{ placeholder() }}</option>
      }
      @for (group of groups(); track group.name) {
        @if (group.name) {
          <optgroup [label]="group.name">
            @for (option of group.options; track option.value) {
              <option
                [value]="option.value"
                [selected]="option.value === value()"
                [disabled]="option.disabled"
              >
                {{ option.label }}
              </option>
            }
          </optgroup>
        } @else {
          @for (option of group.options; track option.value) {
            <option
              [value]="option.value"
              [selected]="option.value === value()"
              [disabled]="option.disabled"
            >
              {{ option.label }}
            </option>
          }
        }
      }
    </select>
    <mf-field-message
      [error]="error()"
      [hint]="hint()"
      [errorId]="id + '-error'"
      [hintId]="id + '-hint'"
    />
  `,
})
export class SelectComponent<T extends string = string> {
  readonly value = model<T | ''>('');
  readonly options = input.required<SelectOption<T>[]>();
  readonly label = input<string | null>(null);
  readonly ariaLabel = input<string | null>(null);
  readonly hint = input<string | null | undefined>(null);
  readonly error = input<string | null | undefined>(null);
  readonly placeholder = input<string | null>(null);
  readonly required = input(false);
  readonly optional = input(false);
  readonly disabled = input(false);
  readonly size = input<'sm' | 'md'>('md');

  protected readonly id = uniqueId('mf-select');
  protected readonly describedBy = computed(() => describedBy(this.id, this.error(), this.hint()));
  protected readonly groups = computed(() => {
    const groups: { name: string; options: SelectOption<T>[] }[] = [];
    for (const option of this.options()) {
      const name = option.group ?? '';
      let group = groups.find((g) => g.name === name);
      if (!group) groups.push((group = { name, options: [] }));
      group.options.push(option);
    }
    return groups;
  });

  protected onChange(event: Event): void {
    this.value.set((event.target as HTMLSelectElement).value as T | '');
  }
}
