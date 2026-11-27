import { Component, input, model } from '@angular/core';
import { IconComponent } from '../icon/icon';
import { uniqueId } from './field';

@Component({
  selector: 'mf-checkbox',
  imports: [IconComponent],
  host: { class: 'flex items-start gap-2.5' },
  template: `
    <span class="relative mt-0.5 grid size-4 shrink-0 place-items-center">
      <input
        type="checkbox"
        class="peer size-4 cursor-pointer appearance-none rounded-xs border border-line-strong bg-surface transition-colors duration-150 checked:border-accent checked:bg-accent indeterminate:border-accent indeterminate:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
        [id]="id"
        [checked]="checked()"
        [indeterminate]="indeterminate()"
        [disabled]="disabled()"
        [attr.aria-describedby]="description() ? id + '-desc' : null"
        [attr.aria-label]="ariaLabel()"
        (change)="onChange($event)"
      />
      @if (indeterminate()) {
        <mf-icon
          name="minus"
          class="pointer-events-none absolute size-3 text-accent-fg"
          [strokeWidth]="3"
        />
      } @else {
        <mf-icon
          name="check"
          class="pointer-events-none absolute size-3 text-accent-fg opacity-0 peer-checked:opacity-100"
          [strokeWidth]="3"
        />
      }
    </span>
    <span class="min-w-0">
      <label
        [for]="id"
        class="cursor-pointer text-[13px] text-fg select-none"
        [class.opacity-60]="disabled()"
        ><ng-content
      /></label>
      @if (description()) {
        <span [id]="id + '-desc'" class="mt-0.5 block text-xs text-fg-subtle">{{
          description()
        }}</span>
      }
    </span>
  `,
})
export class CheckboxComponent {
  readonly checked = model(false);
  readonly indeterminate = input(false);
  readonly disabled = input(false);
  readonly description = input<string | null>(null);
  readonly ariaLabel = input<string | null>(null);

  protected readonly id = uniqueId('mf-checkbox');

  protected onChange(event: Event): void {
    this.checked.set((event.target as HTMLInputElement).checked);
  }
}

@Component({
  selector: 'mf-switch',
  host: { class: 'flex items-start justify-between gap-4' },
  template: `
    @if (hasLabel()) {
      <span class="min-w-0">
        <label [for]="id" class="block cursor-pointer text-[13px] font-medium text-fg select-none"
          ><ng-content
        /></label>
        @if (description()) {
          <span [id]="id + '-desc'" class="mt-0.5 block text-xs leading-relaxed text-fg-subtle">{{
            description()
          }}</span>
        }
      </span>
    }
    <button
      type="button"
      role="switch"
      [id]="id"
      [attr.aria-checked]="checked()"
      [attr.aria-label]="ariaLabel()"
      [attr.aria-describedby]="description() ? id + '-desc' : null"
      [disabled]="disabled()"
      class="relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-50"
      [class]="checked() ? 'border-accent bg-accent' : 'border-line-strong bg-elevated'"
      (click)="toggle()"
    >
      <span
        class="inline-block size-3.5 rounded-full bg-white shadow-sm transition-transform duration-200"
        [class]="checked() ? 'translate-x-[17px]' : 'translate-x-[2px]'"
      ></span>
    </button>
  `,
})
export class SwitchComponent {
  readonly checked = model(false);
  readonly disabled = input(false);
  readonly description = input<string | null>(null);
  readonly ariaLabel = input<string | null>(null);
  readonly hasLabel = input(true);

  protected readonly id = uniqueId('mf-switch');

  toggle(): void {
    if (!this.disabled()) this.checked.set(!this.checked());
  }
}
