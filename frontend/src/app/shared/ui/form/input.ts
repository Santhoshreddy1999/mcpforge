import {
  Component,
  ElementRef,
  computed,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { IconComponent } from '../icon/icon';
import type { IconName } from '../icon/icons';
import { FieldLabelComponent, FieldMessageComponent, describedBy, uniqueId } from './field';

@Component({
  selector: 'mf-input',
  imports: [IconComponent, FieldLabelComponent, FieldMessageComponent],
  host: { class: 'block min-w-0' },
  template: `
    @if (label()) {
      <mf-field-label [for]="id()" [required]="required()" [optional]="optional()">{{
        label()
      }}</mf-field-label>
    }
    <div class="relative">
      @if (icon(); as name) {
        <mf-icon
          [name]="name"
          class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-fg-subtle"
        />
      }
      @if (prefix()) {
        <span
          class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 font-mono text-xs text-fg-subtle"
          >{{ prefix() }}</span
        >
      }
      <input
        #control
        class="mf-input"
        [class.mf-input-mono]="mono()"
        [class.pl-8]="!!icon()"
        [style.padding-left.ch]="prefix() ? prefix()!.length + 2.5 : null"
        [class.pr-9]="type() === 'password' || clearable()"
        [id]="id()"
        [type]="effectiveType()"
        [value]="value() ?? ''"
        [attr.name]="name()"
        [attr.placeholder]="placeholder()"
        [attr.autocomplete]="autocomplete()"
        [attr.inputmode]="inputmode()"
        [attr.min]="min()"
        [attr.max]="max()"
        [attr.step]="step()"
        [attr.maxlength]="maxlength()"
        [attr.pattern]="pattern()"
        [attr.spellcheck]="mono() ? false : null"
        [attr.aria-invalid]="error() ? true : null"
        [attr.aria-describedby]="describedBy()"
        [attr.aria-label]="label() ? null : ariaLabel()"
        [required]="required()"
        [disabled]="disabled()"
        [readOnly]="readonly()"
        (input)="onInput($event)"
        (blur)="blurred.emit()"
        (keydown.enter)="enter.emit()"
      />
      @if (type() === 'password') {
        <button
          type="button"
          class="absolute top-1/2 right-1.5 grid size-6 -translate-y-1/2 place-items-center rounded-sm text-fg-subtle hover:text-fg"
          [attr.aria-label]="revealed() ? 'Hide value' : 'Show value'"
          (click)="revealed.set(!revealed())"
        >
          <mf-icon [name]="revealed() ? 'eye-off' : 'eye'" class="size-3.5" />
        </button>
      } @else if (clearable() && value()) {
        <button
          type="button"
          class="absolute top-1/2 right-1.5 grid size-6 -translate-y-1/2 place-items-center rounded-sm text-fg-subtle hover:text-fg"
          aria-label="Clear"
          (click)="clear()"
        >
          <mf-icon name="x" class="size-3.5" />
        </button>
      }
    </div>
    <mf-field-message
      [error]="error()"
      [hint]="hint()"
      [errorId]="id() + '-error'"
      [hintId]="id() + '-hint'"
    />
  `,
})
export class InputComponent {
  readonly value = model<string>('');
  readonly label = input<string | null>(null);
  readonly ariaLabel = input<string | null>(null);
  readonly hint = input<string | null | undefined>(null);
  readonly error = input<string | null | undefined>(null);
  readonly placeholder = input<string | null>(null);
  readonly type = input<
    'text' | 'email' | 'password' | 'url' | 'search' | 'number' | 'date' | 'datetime-local' | 'time'
  >('text');
  readonly name = input<string | null>(null);
  readonly autocomplete = input<string | null>(null);
  readonly inputmode = input<string | null>(null);
  readonly icon = input<IconName | null>(null);
  readonly prefix = input<string | null>(null);
  readonly mono = input(false);
  readonly required = input(false);
  readonly optional = input(false);
  readonly disabled = input(false);
  readonly readonly = input(false);
  readonly clearable = input(false);
  readonly min = input<string | number | null>(null);
  readonly max = input<string | number | null>(null);
  readonly step = input<string | number | null>(null);
  readonly maxlength = input<number | null>(null);
  readonly pattern = input<string | null>(null);
  readonly inputId = input<string | null>(null);

  readonly blurred = output<void>();
  readonly enter = output<void>();

  private readonly generatedId = uniqueId('mf-input');
  private readonly control = viewChild.required<ElementRef<HTMLInputElement>>('control');
  protected readonly revealed = signal(false);
  protected readonly id = computed(() => this.inputId() ?? this.generatedId);
  protected readonly effectiveType = computed(() =>
    this.type() === 'password' && this.revealed() ? 'text' : this.type(),
  );
  protected readonly describedBy = computed(() =>
    describedBy(this.id(), this.error(), this.hint()),
  );

  focus(): void {
    this.control().nativeElement.focus();
  }

  select(): void {
    this.control().nativeElement.select();
  }

  protected onInput(event: Event): void {
    this.value.set((event.target as HTMLInputElement).value);
  }

  protected clear(): void {
    this.value.set('');
    this.focus();
  }
}
