import { Component, effect, input, model, signal, untracked } from '@angular/core';
import { prettyJson, stableStringify } from '../../../core/util/json';
import { describedBy, FieldLabelComponent, FieldMessageComponent, uniqueId } from './field';

export type JsonExpectation = 'any' | 'object' | 'array';

/**
 * Small JSON value editor (mono textarea). Emits the parsed value only when the text is valid,
 * so the model always holds the last valid value while the user types.
 */
@Component({
  selector: 'mf-json-field',
  imports: [FieldLabelComponent, FieldMessageComponent],
  host: { class: 'block' },
  template: `
    @if (label()) {
      <mf-field-label [for]="id" [optional]="optional()">{{ label() }}</mf-field-label>
    }
    <textarea
      [id]="id"
      class="mf-input mf-input-mono resize-y leading-relaxed"
      [rows]="rows()"
      [value]="text()"
      [placeholder]="placeholder()"
      spellcheck="false"
      [attr.aria-invalid]="parseError() ? 'true' : null"
      [attr.aria-describedby]="describedBy(id, parseError(), hint())"
      (input)="onInput($any($event.target).value)"
      (blur)="reformat()"
    ></textarea>
    <mf-field-message
      [error]="parseError()"
      [hint]="hint()"
      [errorId]="id + '-error'"
      [hintId]="id + '-hint'"
    />
  `,
})
export class JsonFieldComponent {
  readonly value = model<unknown>(null);
  readonly label = input<string | null>(null);
  readonly hint = input<string | null>(null);
  readonly placeholder = input('{}');
  readonly rows = input(5);
  readonly optional = input(false);
  readonly expect = input<JsonExpectation>('any');
  /** Treat an empty text as `null` instead of an error. */
  readonly allowEmpty = input(true);

  protected readonly id = uniqueId('mf-json');
  protected readonly text = signal('');
  protected readonly parseError = signal<string | null>(null);
  protected readonly describedBy = describedBy;

  constructor() {
    effect(() => {
      const external = this.value();
      const current = untracked(this.text);
      if (!untracked(this.parseError) && this.sameAs(current, external)) return;
      this.text.set(external === null || external === undefined ? '' : prettyJson(external));
      this.parseError.set(null);
    });
  }

  protected onInput(text: string): void {
    this.text.set(text);
    if (!text.trim()) {
      if (this.allowEmpty()) {
        this.parseError.set(null);
        this.value.set(null);
      } else {
        this.parseError.set('A value is required.');
      }
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      this.parseError.set(`Invalid JSON: ${(e as Error).message}`);
      return;
    }
    const expected = this.expect();
    if (
      expected === 'object' &&
      (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
    ) {
      this.parseError.set('Expected a JSON object, e.g. { "status": "open" }.');
      return;
    }
    if (expected === 'array' && !Array.isArray(parsed)) {
      this.parseError.set('Expected a JSON array, e.g. [ { "$match": {} } ].');
      return;
    }
    this.parseError.set(null);
    this.value.set(parsed);
  }

  protected reformat(): void {
    if (this.parseError() || !this.text().trim()) return;
    this.text.set(prettyJson(this.value()));
  }

  private sameAs(text: string, value: unknown): boolean {
    if (!text.trim()) return value === null || value === undefined;
    try {
      return stableStringify(JSON.parse(text)) === stableStringify(value);
    } catch {
      return false;
    }
  }
}
