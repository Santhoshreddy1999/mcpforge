import {
  CdkConnectedOverlay,
  CdkOverlayOrigin,
  type ConnectedPosition,
} from '@angular/cdk/overlay';
import {
  Component,
  ElementRef,
  computed,
  effect,
  input,
  model,
  signal,
  viewChild,
} from '@angular/core';
import { IconComponent } from '../icon/icon';
import { FieldLabelComponent, FieldMessageComponent, describedBy, uniqueId } from './field';

export interface ComboboxOption {
  value: string;
  label?: string;
  description?: string;
}

const POSITIONS: ConnectedPosition[] = [
  { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
  { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -4 },
];

/**
 * Text input with a filtered suggestion list (WAI-ARIA combobox). With `allowCustom` the
 * typed text is accepted as-is (e.g. model names); otherwise only listed values are kept.
 */
@Component({
  selector: 'mf-combobox',
  imports: [
    CdkConnectedOverlay,
    CdkOverlayOrigin,
    IconComponent,
    FieldLabelComponent,
    FieldMessageComponent,
  ],
  host: { class: 'block min-w-0' },
  template: `
    @if (label()) {
      <mf-field-label [for]="id" [required]="required()" [optional]="optional()">{{
        label()
      }}</mf-field-label>
    }
    <div class="relative" cdkOverlayOrigin #origin="cdkOverlayOrigin">
      <input
        #control
        class="mf-input pr-8"
        [class.mf-input-mono]="mono()"
        role="combobox"
        autocomplete="off"
        [id]="id"
        [value]="text()"
        [attr.placeholder]="placeholder()"
        [attr.aria-expanded]="open()"
        [attr.aria-controls]="id + '-listbox'"
        [attr.aria-activedescendant]="
          open() && filtered().length ? id + '-opt-' + activeIndex() : null
        "
        [attr.aria-invalid]="error() ? true : null"
        [attr.aria-describedby]="describedBy()"
        [attr.aria-label]="label() ? null : ariaLabel()"
        aria-autocomplete="list"
        [disabled]="disabled()"
        (input)="onInput($event)"
        (focus)="openList()"
        (click)="openList()"
        (keydown)="onKeydown($event)"
        (blur)="commit()"
      />
      <button
        type="button"
        tabindex="-1"
        class="absolute top-1/2 right-1.5 grid size-6 -translate-y-1/2 place-items-center rounded-sm text-fg-subtle hover:text-fg"
        aria-hidden="true"
        (mousedown)="$event.preventDefault(); toggle()"
      >
        <mf-icon name="chevrons-up-down" class="size-3.5" />
      </button>
    </div>
    <ng-template
      cdkConnectedOverlay
      [cdkConnectedOverlayOrigin]="origin"
      [cdkConnectedOverlayOpen]="open() && filtered().length > 0"
      [cdkConnectedOverlayPositions]="positions"
      [cdkConnectedOverlayWidth]="width()"
      (overlayOutsideClick)="close()"
      (detach)="close()"
    >
      <ul
        [id]="id + '-listbox'"
        role="listbox"
        class="mf-menu max-h-64 overflow-auto"
        [attr.aria-label]="label() ?? ariaLabel()"
      >
        @for (option of filtered(); track option.value; let i = $index) {
          <li
            role="option"
            [id]="id + '-opt-' + i"
            [attr.aria-selected]="option.value === value()"
            class="mf-menu-item flex-col items-start gap-0"
            [class.bg-elevated]="i === activeIndex()"
            [class.text-fg]="i === activeIndex()"
            (mousedown)="$event.preventDefault()"
            (click)="choose(option)"
            (mouseenter)="activeIndex.set(i)"
          >
            <span class="flex w-full items-center justify-between gap-2">
              <span class="truncate" [class.font-mono]="mono()">{{
                option.label ?? option.value
              }}</span>
              @if (option.value === value()) {
                <mf-icon name="check" class="size-3.5 text-accent-text" />
              }
            </span>
            @if (option.description) {
              <span class="text-2xs text-fg-subtle">{{ option.description }}</span>
            }
          </li>
        }
      </ul>
    </ng-template>
    <mf-field-message
      [error]="error()"
      [hint]="hint()"
      [errorId]="id + '-error'"
      [hintId]="id + '-hint'"
    />
  `,
})
export class ComboboxComponent {
  readonly value = model<string>('');
  readonly options = input.required<ComboboxOption[]>();
  readonly label = input<string | null>(null);
  readonly ariaLabel = input<string | null>(null);
  readonly hint = input<string | null | undefined>(null);
  readonly error = input<string | null | undefined>(null);
  readonly placeholder = input<string | null>(null);
  readonly allowCustom = input(false);
  readonly mono = input(false);
  readonly required = input(false);
  readonly optional = input(false);
  readonly disabled = input(false);

  protected readonly id = uniqueId('mf-combobox');
  protected readonly positions = POSITIONS;
  protected readonly open = signal(false);
  protected readonly text = signal('');
  protected readonly query = signal('');
  protected readonly activeIndex = signal(0);
  private readonly control = viewChild.required<ElementRef<HTMLInputElement>>('control');
  protected readonly width = signal<number>(240);

  protected readonly describedBy = computed(() => describedBy(this.id, this.error(), this.hint()));
  protected readonly filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    const options = this.options();
    if (!q) return options;
    return options.filter(
      (o) => o.value.toLowerCase().includes(q) || (o.label ?? '').toLowerCase().includes(q),
    );
  });

  constructor() {
    effect(() => {
      const value = this.value();
      const match = this.options().find((o) => o.value === value);
      this.text.set(match?.label ?? value ?? '');
    });
  }

  protected openList(): void {
    if (this.disabled()) return;
    this.width.set(this.control().nativeElement.getBoundingClientRect().width || 240);
    this.query.set('');
    const index = this.filtered().findIndex((o) => o.value === this.value());
    this.activeIndex.set(Math.max(0, index));
    this.open.set(true);
  }

  protected close(): void {
    this.open.set(false);
  }

  protected toggle(): void {
    if (this.open()) this.close();
    else {
      this.control().nativeElement.focus();
      this.openList();
    }
  }

  protected onInput(event: Event): void {
    const text = (event.target as HTMLInputElement).value;
    this.text.set(text);
    this.query.set(text);
    this.activeIndex.set(0);
    if (!this.open()) this.open.set(true);
    if (this.allowCustom()) this.value.set(text);
  }

  protected choose(option: ComboboxOption): void {
    this.value.set(option.value);
    this.text.set(option.label ?? option.value);
    this.close();
  }

  protected commit(): void {
    this.close();
    if (this.allowCustom()) return;
    const match = this.options().find((o) => o.value === this.value());
    this.text.set(match?.label ?? this.value());
  }

  protected onKeydown(event: KeyboardEvent): void {
    const options = this.filtered();
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!this.open()) this.openList();
        else this.activeIndex.set(Math.min(options.length - 1, this.activeIndex() + 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.activeIndex.set(Math.max(0, this.activeIndex() - 1));
        break;
      case 'Enter':
        if (this.open() && options[this.activeIndex()]) {
          event.preventDefault();
          this.choose(options[this.activeIndex()]);
        }
        break;
      case 'Escape':
        if (this.open()) {
          event.preventDefault();
          event.stopPropagation();
          this.close();
        }
        break;
      case 'Tab':
        this.close();
        break;
    }
  }
}
