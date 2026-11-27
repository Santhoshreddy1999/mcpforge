import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import type * as Monaco from 'monaco-editor';
import { CodeBlockComponent } from '../ui/code/code-block';
import { SkeletonComponent } from '../ui/misc';
import type { EditorLanguage } from './code-editor';
import { MonacoLoaderService, type MonacoApi } from './monaco-loader.service';

let nextDiffId = 0;

/** Read-only side-by-side (or inline on narrow screens) diff of two texts. */
@Component({
  selector: 'mf-diff-editor',
  imports: [SkeletonComponent, CodeBlockComponent],
  host: { class: 'relative block min-w-0 overflow-hidden rounded-lg border border-line bg-code' },
  template: `
    <div
      #container
      class="w-full"
      [style.height]="cssHeight()"
      [class.invisible]="state() !== 'ready'"
    ></div>
    @if (state() === 'loading') {
      <div class="absolute inset-0 grid grid-cols-2 gap-6 p-4" aria-hidden="true">
        <div class="space-y-2">
          <mf-skeleton class="h-3 w-3/5" /><mf-skeleton class="h-3 w-2/5" /><mf-skeleton
            class="h-3 w-1/2"
          />
        </div>
        <div class="space-y-2">
          <mf-skeleton class="h-3 w-3/5" /><mf-skeleton class="h-3 w-1/2" /><mf-skeleton
            class="h-3 w-2/3"
          />
        </div>
      </div>
    } @else if (state() === 'fallback') {
      <div class="absolute inset-0 overflow-auto">
        <mf-code-block
          [code]="modified()"
          [copyable]="false"
          [maxHeight]="null"
          class="!rounded-none !border-0"
        />
      </div>
    }
  `,
})
export class DiffEditorComponent {
  readonly original = input.required<string>();
  readonly modified = input.required<string>();
  readonly language = input<EditorLanguage>('plaintext');
  readonly height = input<string | number>(420);
  readonly sideBySide = input<boolean | 'auto'>('auto');

  private readonly loader = inject(MonacoLoaderService);
  private readonly container = viewChild.required<ElementRef<HTMLDivElement>>('container');
  protected readonly state = signal<'loading' | 'ready' | 'fallback'>('loading');
  protected readonly cssHeight = computed(() => {
    const h = this.height();
    return typeof h === 'number' ? `${h}px` : h;
  });

  private monaco: MonacoApi | null = null;
  private editor: Monaco.editor.IStandaloneDiffEditor | null = null;
  private originalModel: Monaco.editor.ITextModel | null = null;
  private modifiedModel: Monaco.editor.ITextModel | null = null;
  private readonly id = nextDiffId++;

  constructor() {
    afterNextRender(() => void this.init());

    effect(() => {
      const original = this.original();
      const modified = this.modified();
      const language = this.language();
      if (this.state() !== 'ready' || !this.monaco) return;
      this.originalModel?.setValue(original);
      this.modifiedModel?.setValue(modified);
      if (this.originalModel) this.monaco.editor.setModelLanguage(this.originalModel, language);
      if (this.modifiedModel) this.monaco.editor.setModelLanguage(this.modifiedModel, language);
    });

    inject(DestroyRef).onDestroy(() => {
      this.editor?.dispose();
      this.originalModel?.dispose();
      this.modifiedModel?.dispose();
    });
  }

  private async init(): Promise<void> {
    let monaco: MonacoApi;
    try {
      monaco = await this.loader.load();
    } catch {
      this.state.set('fallback');
      return;
    }
    const host = this.container().nativeElement;
    if (!host.isConnected) return;
    this.monaco = monaco;
    const mode = this.sideBySide();
    const sideBySide = mode === 'auto' ? host.getBoundingClientRect().width >= 760 : mode;
    this.originalModel = monaco.editor.createModel(
      this.original(),
      this.language(),
      monaco.Uri.parse(`inmemory://mcpforge/diff-${this.id}/original`),
    );
    this.modifiedModel = monaco.editor.createModel(
      this.modified(),
      this.language(),
      monaco.Uri.parse(`inmemory://mcpforge/diff-${this.id}/modified`),
    );
    this.editor = monaco.editor.createDiffEditor(host, {
      theme: this.loader.themeName,
      readOnly: true,
      originalEditable: false,
      automaticLayout: true,
      renderSideBySide: sideBySide,
      useInlineViewWhenSpaceIsLimited: true,
      minimap: { enabled: false },
      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: 12.5,
      lineHeight: 20,
      scrollBeyondLastLine: false,
      renderOverviewRuler: false,
      hideUnchangedRegions: {
        enabled: true,
        contextLineCount: 3,
        minimumLineCount: 6,
        revealLineCount: 10,
      },
    });
    this.editor.setModel({ original: this.originalModel, modified: this.modifiedModel });
    this.state.set('ready');
  }
}
