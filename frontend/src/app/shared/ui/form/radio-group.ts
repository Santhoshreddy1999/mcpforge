import { Component, input, model } from '@angular/core';
import { IconComponent } from '../icon/icon';
import type { IconName } from '../icon/icons';
import { uniqueId } from './field';

export interface RadioOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  icon?: IconName;
  disabled?: boolean;
  badge?: string;
}

/** Native radio group. `variant="cards"` renders selectable tiles. */
@Component({
  selector: 'mf-radio-group',
  imports: [IconComponent],
  host: { class: 'block' },
  template: `
    <fieldset>
      @if (label()) {
        <legend class="mf-label">{{ label() }}</legend>
      }
      <div
        role="radiogroup"
        [attr.aria-label]="label() ? null : ariaLabel()"
        [class]="variant() === 'cards' ? 'grid gap-2.5 ' + gridClass() : 'space-y-2.5'"
      >
        @for (option of options(); track option.value) {
          @let selected = option.value === value();
          <label
            [class]="
              variant() === 'cards'
                ? 'relative flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition-[border-color,background-color,box-shadow] duration-150 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent/40 ' +
                  (selected
                    ? 'border-accent/70 bg-accent/8 shadow-[0_0_0_1px_var(--mf-accent)]'
                    : 'border-line bg-surface hover:border-line-strong')
                : 'flex cursor-pointer items-start gap-2.5'
            "
            [class.opacity-50]="option.disabled"
            [class.pointer-events-none]="option.disabled"
          >
            <input
              type="radio"
              class="peer mt-0.5 size-4 shrink-0 cursor-pointer appearance-none rounded-full border border-line-strong bg-surface transition-all duration-150 checked:border-[5px] checked:border-accent"
              [class.sr-only]="variant() === 'cards' && !!option.icon"
              [name]="name"
              [value]="option.value"
              [checked]="selected"
              [disabled]="option.disabled"
              (change)="value.set(option.value)"
            />
            @if (variant() === 'cards' && option.icon) {
              <span
                class="grid size-8 shrink-0 place-items-center rounded-md border transition-colors duration-150"
                [class]="
                  selected
                    ? 'border-accent/40 bg-accent/15 text-accent-text'
                    : 'border-line bg-elevated text-fg-muted'
                "
              >
                <mf-icon [name]="option.icon" class="size-4" />
              </span>
            }
            <span class="min-w-0">
              <span class="flex items-center gap-2 text-[13px] font-medium text-fg">
                {{ option.label }}
                @if (option.badge) {
                  <span
                    class="rounded-xs bg-elevated px-1.5 py-px text-2xs font-medium text-fg-subtle"
                    >{{ option.badge }}</span
                  >
                }
              </span>
              @if (option.description) {
                <span class="mt-0.5 block text-xs leading-relaxed text-fg-subtle">{{
                  option.description
                }}</span>
              }
            </span>
          </label>
        }
      </div>
    </fieldset>
  `,
})
export class RadioGroupComponent<T extends string = string> {
  readonly options = input.required<RadioOption<T>[]>();
  readonly value = model<T | null>(null);
  readonly label = input<string | null>(null);
  readonly ariaLabel = input<string | null>(null);
  readonly variant = input<'list' | 'cards'>('list');
  readonly columns = input<1 | 2 | 3 | 4>(2);

  protected readonly name = uniqueId('mf-radio');

  protected gridClass(): string {
    return {
      1: 'grid-cols-1',
      2: 'sm:grid-cols-2',
      3: 'sm:grid-cols-2 lg:grid-cols-3',
      4: 'sm:grid-cols-2 lg:grid-cols-4',
    }[this.columns()];
  }
}
