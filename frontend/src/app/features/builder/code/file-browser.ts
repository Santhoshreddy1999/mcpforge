import { Component, computed, input, model, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { type Observable, of } from 'rxjs';
import { formatBytes } from '../../../core/util/format';
import { CodeEditorComponent } from '../../../shared/editor/code-editor';
import { CopyButtonComponent } from '../../../shared/ui/copy-button';
import { IconComponent } from '../../../shared/ui/icon/icon';
import { SkeletonComponent } from '../../../shared/ui/misc';
import { ErrorStateComponent } from '../../../shared/ui/states';
import { defaultFile, editorLanguageFor, flattenTree, type FileLike } from './file-tree';

/** Folder tree plus read-only Monaco viewer for generated source files. */
@Component({
  selector: 'mf-file-browser',
  imports: [
    CodeEditorComponent,
    CopyButtonComponent,
    IconComponent,
    SkeletonComponent,
    ErrorStateComponent,
  ],
  host: { class: 'block' },
  template: `
    <div
      class="grid overflow-hidden rounded-lg border border-line bg-surface lg:grid-cols-[260px_minmax(0,1fr)]"
    >
      <nav
        class="max-h-64 overflow-y-auto border-b border-line py-1.5 lg:max-h-none lg:border-r lg:border-b-0"
        [style.height]="navHeight()"
        aria-label="Generated files"
      >
        <ul role="tree" aria-label="Files" data-testid="file-tree">
          @for (node of nodes(); track node.path) {
            <li
              role="treeitem"
              [attr.aria-expanded]="node.kind === 'dir' ? !collapsed().has(node.path) : null"
              [attr.aria-selected]="node.kind === 'file' ? node.path === selectedPath() : null"
            >
              <button
                type="button"
                class="flex w-full items-center gap-1.5 py-1 pr-3 text-left text-[12.5px] transition-colors"
                [style.padding-left.px]="10 + node.depth * 14"
                [class]="
                  node.path === selectedPath()
                    ? 'bg-accent/12 text-fg'
                    : 'text-fg-muted hover:bg-elevated hover:text-fg'
                "
                (click)="node.kind === 'dir' ? toggle(node.path) : selected.set(node.path)"
              >
                @if (node.kind === 'dir') {
                  <mf-icon
                    [name]="collapsed().has(node.path) ? 'chevron-right' : 'chevron-down'"
                    class="size-3 shrink-0 text-fg-subtle"
                  />
                  <mf-icon
                    [name]="collapsed().has(node.path) ? 'folder' : 'folder-open'"
                    class="size-3.5 shrink-0 text-fg-subtle"
                  />
                } @else {
                  <span class="w-3 shrink-0"></span>
                  <mf-icon [name]="iconFor(node.name)" class="size-3.5 shrink-0 text-fg-subtle" />
                }
                <span class="min-w-0 flex-1 truncate font-mono">{{ node.name }}</span>
                @if (node.kind === 'file') {
                  <span class="shrink-0 text-2xs text-fg-subtle tabular-nums">{{
                    bytes(node.size)
                  }}</span>
                }
              </button>
            </li>
          }
        </ul>
      </nav>
      <section class="flex min-w-0 flex-col" aria-label="File contents">
        @if (current(); as file) {
          <header class="flex items-center gap-2 border-b border-line px-3 py-2">
            <mf-icon [name]="iconFor(file.path)" class="size-3.5 text-fg-subtle" />
            <span
              class="min-w-0 flex-1 truncate font-mono text-xs text-fg"
              data-testid="file-path"
              >{{ file.path }}</span
            >
            <span class="text-2xs text-fg-subtle">{{ bytes(file.size) }}</span>
            @if (text.hasValue()) {
              <mf-copy-button [text]="text.value()" label="Copy file" size="xs" />
            }
          </header>
          @if (text.error()) {
            <mf-error-state
              [compact]="true"
              [error]="text.error()"
              title="The file couldn’t be loaded"
              (retry)="text.reload()"
            />
          } @else if (text.hasValue()) {
            <mf-code-editor
              class="rounded-none border-0"
              [value]="text.value()"
              [language]="language()"
              [readOnly]="true"
              [height]="editorHeight()"
              [ariaLabel]="file.path"
              [path]="file.path"
            />
          } @else {
            <div class="space-y-2 p-4">
              <mf-skeleton class="h-3 w-1/3" />
              <mf-skeleton class="h-3 w-1/2" />
              <mf-skeleton class="h-3 w-2/5" />
            </div>
          }
        } @else {
          <p class="p-6 text-center text-xs text-fg-subtle">Select a file to view it.</p>
        }
      </section>
    </div>
  `,
})
export class FileBrowserComponent {
  readonly files = input.required<FileLike[]>();
  /** Lazy content loader; omit when `contents` holds every file. */
  readonly loader = input<((path: string) => Observable<string>) | null>(null);
  readonly contents = input<Record<string, string> | null>(null);
  readonly selected = model<string | null>(null);
  readonly height = input(560);

  protected readonly bytes = formatBytes;
  protected readonly collapsed = signal<ReadonlySet<string>>(new Set());
  protected readonly nodes = computed(() => flattenTree(this.files(), this.collapsed()));
  protected readonly selectedPath = computed(() => {
    const files = this.files();
    const wanted = this.selected();
    return wanted && files.some((f) => f.path === wanted) ? wanted : defaultFile(files);
  });
  protected readonly current = computed(
    () => this.files().find((f) => f.path === this.selectedPath()) ?? null,
  );
  protected readonly language = computed(() => {
    const file = this.current();
    return file ? editorLanguageFor(file) : 'plaintext';
  });
  protected readonly navHeight = computed(() => `${this.height() + 41}px`);
  protected readonly editorHeight = computed(() => this.height());

  protected readonly text = rxResource({
    params: () => this.selectedPath() ?? undefined,
    stream: ({ params }) => {
      const inline = this.contents();
      if (inline) return of(inline[params] ?? '');
      const load = this.loader();
      return load ? load(params) : of('');
    },
  });

  protected toggle(path: string): void {
    this.collapsed.update((set) => {
      const next = new Set(set);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  protected iconFor(name: string) {
    if (/\.(md|txt)$/i.test(name)) return 'file-text' as const;
    if (/\.json$/i.test(name)) return 'file-json' as const;
    if (/(^|\/)Dockerfile$/.test(name)) return 'container' as const;
    return 'file-code' as const;
  }
}
