import { Component, effect, input, model, signal, untracked } from '@angular/core';
import { stableStringify } from '../../../core/util/json';
import { ButtonComponent } from '../button';
import { IconButtonComponent } from '../icon-button';
import { FieldLabelComponent } from './field';

interface Row {
  uid: number;
  key: string;
  value: string;
}

let nextRow = 0;

function toRecord(rows: Row[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) if (row.key.trim()) out[row.key.trim()] = row.value;
  return out;
}

/** Editable list of string pairs (query parameters, headers, error messages). */
@Component({
  selector: 'mf-key-value-editor',
  imports: [ButtonComponent, IconButtonComponent, FieldLabelComponent],
  host: { class: 'block' },
  template: `
    @if (label()) {
      <mf-field-label [optional]="optional()">{{ label() }}</mf-field-label>
    }
    <div class="space-y-2">
      @for (row of rows(); track row.uid; let i = $index) {
        <div class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-2">
          <input
            class="mf-input mf-input-mono"
            [value]="row.key"
            [placeholder]="keyPlaceholder()"
            [attr.aria-label]="keyLabel() + ' ' + (i + 1)"
            (input)="update(row.uid, 'key', $any($event.target).value)"
          />
          <input
            class="mf-input mf-input-mono"
            [value]="row.value"
            [placeholder]="valuePlaceholder()"
            [attr.aria-label]="valueLabel() + ' ' + (i + 1)"
            (input)="update(row.uid, 'value', $any($event.target).value)"
          />
          <button
            mfIconButton
            type="button"
            icon="trash"
            variant="danger"
            label="Remove row"
            (click)="remove(row.uid)"
          ></button>
        </div>
      } @empty {
        <p class="text-xs text-fg-subtle">{{ emptyText() }}</p>
      }
      <button mfButton type="button" size="sm" variant="ghost" icon="plus" (click)="add()">
        {{ addLabel() }}
      </button>
    </div>
    @if (hint()) {
      <p class="mf-hint">{{ hint() }}</p>
    }
  `,
})
export class KeyValueEditorComponent {
  readonly value = model<Record<string, string>>({});
  readonly label = input<string | null>(null);
  readonly hint = input<string | null>(null);
  readonly optional = input(false);
  readonly keyLabel = input('Name');
  readonly valueLabel = input('Value');
  readonly keyPlaceholder = input('name');
  readonly valuePlaceholder = input('value');
  readonly addLabel = input('Add row');
  readonly emptyText = input('Nothing configured.');

  protected readonly rows = signal<Row[]>([]);

  constructor() {
    effect(() => {
      const external = this.value() ?? {};
      const current = untracked(this.rows);
      if (stableStringify(toRecord(current)) === stableStringify(external)) return;
      this.rows.set(
        Object.entries(external).map(([key, value]) => ({ uid: nextRow++, key, value })),
      );
    });
  }

  protected add(): void {
    this.rows.update((rows) => [...rows, { uid: nextRow++, key: '', value: '' }]);
  }

  protected remove(uid: number): void {
    this.rows.update((rows) => rows.filter((r) => r.uid !== uid));
    this.emit();
  }

  protected update(uid: number, part: 'key' | 'value', text: string): void {
    this.rows.update((rows) => rows.map((r) => (r.uid === uid ? { ...r, [part]: text } : r)));
    this.emit();
  }

  private emit(): void {
    this.value.set(toRecord(this.rows()));
  }
}
