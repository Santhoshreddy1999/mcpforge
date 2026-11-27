import { Component, computed, input, output } from '@angular/core';
import { CopyButtonComponent } from '../copy-button';
import { highlight, type CodeLanguage } from './highlight';

/** Read-only, syntax-highlighted snippet with a copy button. */
@Component({
  selector: 'mf-code-block',
  imports: [CopyButtonComponent],
  host: { class: 'block min-w-0 overflow-hidden rounded-lg border border-line bg-code' },
  template: `
    @if (title() || copyable()) {
      <div class="flex h-9 items-center justify-between gap-2 border-b border-line pr-1.5 pl-3">
        <span class="min-w-0 truncate font-mono text-2xs text-fg-subtle">{{
          title() ?? language()
        }}</span>
        @if (copyable()) {
          <mf-copy-button
            [text]="code()"
            [label]="copyLabel()"
            size="xs"
            (didCopy)="copied.emit()"
          />
        }
      </div>
    }
    <pre
      class="overflow-auto p-3 font-mono text-[12px] leading-[1.65] text-fg"
      [class.whitespace-pre-wrap]="wrap()"
      [class.break-all]="wrap()"
      [style.max-height.px]="maxHeight()"
      tabindex="0"
      [attr.aria-label]="title() ?? 'Code'"
    ><code>@for (line of lines(); track $index; let i = $index) {@if (lineNumbers()) {<span class="mr-4 inline-block w-8 text-right text-fg-subtle/70 select-none">{{ i + 1 }}</span>}@for (tok of line; track $index) {<span [class]="tok.cls ?? ''">{{ tok.text }}</span>}
}</code></pre>
  `,
})
export class CodeBlockComponent {
  readonly code = input.required<string>();
  readonly language = input<CodeLanguage>('text');
  readonly title = input<string | null>(null);
  readonly copyable = input(true);
  readonly copyLabel = input('Copy');
  readonly lineNumbers = input(false);
  readonly wrap = input(false);
  readonly maxHeight = input<number | null>(420);
  readonly copied = output<void>();

  protected readonly lines = computed(() => {
    const lines = highlight(this.code() ?? '', this.language());
    if (lines.length > 1 && lines[lines.length - 1].every((t) => !t.text)) lines.pop();
    return lines;
  });
}
