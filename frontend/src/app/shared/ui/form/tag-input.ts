import { Component, computed, input, model, signal } from '@angular/core';
import { IconComponent } from '../icon/icon';
import { describedBy, FieldLabelComponent, FieldMessageComponent, uniqueId } from './field';

/** Chip-style list input for tags, scopes and similar short strings. Enter or comma adds. */
@Component({
  selector: 'mf-tag-input',
  imports: [IconComponent, FieldLabelComponent, FieldMessageComponent],
  host: { class: 'block' },
  template: `
    @if (label()) {
      <mf-field-label [for]="id" [optional]="optional()">{{ label() }}</mf-field-label>
    }
    <div
      class="flex min-h-9 w-full cursor-text flex-wrap items-center gap-1.5 rounded-md border bg-surface px-2 py-1.5 shadow-soft transition-[border-color,box-shadow] duration-150 focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/20"
      [class]="shownError() ? 'border-danger/60' : 'border-line hover:border-line-strong'"
      (click)="field.focus()"
      role="presentation"
    >
      @for (tag of value(); track tag) {
        <span
          class="inline-flex items-center gap-1 rounded-sm border border-line bg-elevated py-0.5 pr-1 pl-1.5 text-xs text-fg"
          [class]="mono() ? 'font-mono' : ''"
        >
          {{ tag }}
          <button
            type="button"
            class="rounded-xs text-fg-subtle hover:text-fg"
            [attr.aria-label]="'Remove ' + tag"
            (click)="remove(tag); $event.stopPropagation()"
          >
            <mf-icon name="x" class="size-3" />
          </button>
        </span>
      }
      <input
        #field
        [id]="id"
        class="h-6 min-w-24 flex-1 bg-transparent px-1 text-[13px] text-fg outline-none placeholder:text-fg-subtle"
        [class]="mono() ? 'font-mono' : ''"
        [placeholder]="value().length ? '' : (placeholder() ?? 'Type and press Enter')"
        [value]="draft()"
        [attr.aria-label]="label() ? null : (ariaLabel() ?? 'Add entry')"
        [attr.aria-invalid]="shownError() ? 'true' : null"
        [attr.aria-describedby]="describedBy(id, shownError(), hint())"
        (input)="draft.set(field.value)"
        (keydown)="onKeydown($event)"
        (blur)="commit()"
        (paste)="onPaste($event)"
      />
    </div>
    <mf-field-message
      [error]="shownError()"
      [hint]="hint()"
      [errorId]="id + '-error'"
      [hintId]="id + '-hint'"
    />
  `,
})
export class TagInputComponent {
  readonly value = model<string[]>([]);
  readonly label = input<string | null>(null);
  readonly ariaLabel = input<string | null>(null);
  readonly hint = input<string | null>(null);
  readonly error = input<string | null | undefined>(null);
  readonly placeholder = input<string | null>(null);
  readonly optional = input(false);
  readonly mono = input(false);
  /** Optional validation for a single entry; return a message to reject it. */
  readonly validate = input<((tag: string) => string | null) | null>(null);
  readonly max = input(50);

  protected readonly id = uniqueId('mf-tags');
  protected readonly draft = signal('');
  protected readonly localError = signal<string | null>(null);
  protected readonly shownError = computed(() => this.error() || this.localError());
  protected readonly describedBy = describedBy;

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      this.commit();
    } else if (event.key === 'Backspace' && !this.draft() && this.value().length) {
      this.value.update((tags) => tags.slice(0, -1));
    }
  }

  protected onPaste(event: ClipboardEvent): void {
    const text = event.clipboardData?.getData('text') ?? '';
    if (!/[,\n]/.test(text)) return;
    event.preventDefault();
    for (const part of text.split(/[,\n]/)) this.add(part);
  }

  protected commit(): void {
    if (this.add(this.draft())) this.draft.set('');
  }

  protected remove(tag: string): void {
    this.value.update((tags) => tags.filter((t) => t !== tag));
  }

  private add(raw: string): boolean {
    const tag = raw.trim();
    this.localError.set(null);
    if (!tag || this.value().includes(tag)) return true;
    if (this.value().length >= this.max()) {
      this.localError.set(`At most ${this.max()} entries.`);
      return false;
    }
    const problem = this.validate()?.(tag) ?? null;
    if (problem) {
      this.localError.set(problem);
      return false;
    }
    this.value.update((tags) => [...tags, tag]);
    return true;
  }
}
