import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type * as Monaco from 'monaco-editor';
import { SkeletonComponent } from '../ui/misc';
import { MonacoLoaderService, type MonacoApi } from './monaco-loader.service';

export type EditorLanguage =
  | 'json'
  | 'yaml'
  | 'python'
  | 'typescript'
  | 'javascript'
  | 'sql'
  | 'markdown'
  | 'plaintext'
  | 'shell'
  | 'dockerfile'
  | 'ini';

export interface EditorMarker {
  message: string;
  severity: 'error' | 'warning' | 'info';
  startLine: number;
  startColumn: number;
  endLine?: number;
  endColumn?: number;
  source?: string;
}

let nextModelId = 0;

/**
 * Monaco-backed editor with two-way `value`. Falls back to a plain textarea if Monaco cannot
 * be loaded so editing never becomes impossible.
 */
@Component({
  selector: 'mf-code-editor',
  imports: [SkeletonComponent],
  host: { class: 'relative block min-w-0 overflow-hidden rounded-lg border border-line bg-code' },
  template: `
    <div
      #container
      class="w-full"
      [style.height]="cssHeight()"
      [class.invisible]="state() !== 'ready'"
      [attr.aria-label]="ariaLabel()"
    ></div>
    @if (state() === 'loading') {
      <div class="absolute inset-0 space-y-2 p-4" aria-hidden="true">
        <mf-skeleton class="h-3 w-2/5" />
        <mf-skeleton class="h-3 w-3/5" />
        <mf-skeleton class="h-3 w-1/2" />
        <mf-skeleton class="h-3 w-2/3" />
      </div>
    } @else if (state() === 'fallback') {
      <textarea
        class="absolute inset-0 h-full w-full resize-none bg-code p-3 font-mono text-[12.5px] leading-relaxed text-fg outline-none"
        [value]="value()"
        [readOnly]="readOnly()"
        [attr.aria-label]="ariaLabel()"
        spellcheck="false"
        (input)="onFallbackInput($event)"
      ></textarea>
    }
  `,
})
export class CodeEditorComponent {
  readonly value = model<string>('');
  readonly language = input<EditorLanguage>('plaintext');
  readonly readOnly = input(false);
  readonly height = input<string | number>(360);
  readonly ariaLabel = input('Code editor');
  readonly lineNumbers = input(true);
  readonly wordWrap = input(false);
  readonly minimap = input(false);
  /** JSON schema used for validation and completion when `language` is `json`. */
  readonly schema = input<unknown>(null);
  readonly markers = input<EditorMarker[]>([]);
  /** Stable model name, e.g. `manifest.yaml`; also used as schema `fileMatch`. */
  readonly path = input<string | null>(null);

  readonly ready = output<Monaco.editor.IStandaloneCodeEditor>();
  readonly saveRequested = output<void>();

  private readonly loader = inject(MonacoLoaderService);
  private readonly container = viewChild.required<ElementRef<HTMLDivElement>>('container');
  protected readonly state = signal<'loading' | 'ready' | 'fallback'>('loading');
  protected readonly cssHeight = computed(() => {
    const h = this.height();
    return typeof h === 'number' ? `${h}px` : h;
  });

  private monaco: MonacoApi | null = null;
  private editor: Monaco.editor.IStandaloneCodeEditor | null = null;
  private model: Monaco.editor.ITextModel | null = null;
  private applyingExternal = false;
  private readonly modelId = nextModelId++;
  private schemaUri: string | null = null;

  constructor() {
    afterNextRender(() => void this.init());

    effect(() => {
      const value = this.value() ?? '';
      const model = this.model;
      if (!model || this.state() !== 'ready') return;
      if (model.getValue() !== value) {
        this.applyingExternal = true;
        model.pushEditOperations(
          [],
          [{ range: model.getFullModelRange(), text: value }],
          () => null,
        );
        this.applyingExternal = false;
      }
    });

    effect(() => {
      const options = {
        readOnly: this.readOnly(),
        lineNumbers: this.lineNumbers() ? 'on' : 'off',
        wordWrap: this.wordWrap() ? 'on' : 'off',
      } as const;
      if (this.state() === 'ready') this.editor?.updateOptions(options);
    });

    effect(() => {
      const language = this.language();
      if (this.state() === 'ready' && this.model && this.monaco)
        this.monaco.editor.setModelLanguage(this.model, language);
    });

    effect(() => {
      const markers = this.markers();
      if (this.state() !== 'ready' || !this.model || !this.monaco) return;
      const monaco = this.monaco;
      monaco.editor.setModelMarkers(
        this.model,
        'mcpforge',
        markers.map((m) => ({
          message: m.message,
          source: m.source,
          severity:
            m.severity === 'error'
              ? monaco.MarkerSeverity.Error
              : m.severity === 'warning'
                ? monaco.MarkerSeverity.Warning
                : monaco.MarkerSeverity.Info,
          startLineNumber: m.startLine,
          startColumn: m.startColumn,
          endLineNumber: m.endLine ?? m.startLine,
          endColumn:
            m.endColumn ??
            (m.endLine
              ? m.startColumn + 1
              : this.model!.getLineMaxColumn(Math.min(m.startLine, this.model!.getLineCount()))),
        })),
      );
    });

    effect(() => {
      const schema = this.schema();
      if (this.state() !== 'ready') return;
      untracked(() => this.registerSchema(schema));
    });

    inject(DestroyRef).onDestroy(() => {
      if (this.schemaUri) this.loader.unregisterJsonSchema(this.schemaUri);
      this.editor?.dispose();
      this.model?.dispose();
    });
  }

  /** Moves the cursor to a 1-based position and scrolls it into view. */
  revealPosition(line: number, column = 1, endLine?: number, endColumn?: number): void {
    if (!this.editor) return;
    const range = {
      startLineNumber: line,
      startColumn: column,
      endLineNumber: endLine ?? line,
      endColumn: endColumn ?? column,
    };
    this.editor.setSelection(range);
    this.editor.revealRangeInCenter(range);
    this.editor.focus();
  }

  focus(): void {
    this.editor?.focus();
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
    const name = this.path() ?? `editor-${this.modelId}.${extensionFor(this.language())}`;
    const uri = monaco.Uri.parse(`inmemory://mcpforge/${this.modelId}/${name}`);
    this.model = monaco.editor.createModel(this.value() ?? '', this.language(), uri);
    this.editor = monaco.editor.create(host, {
      model: this.model,
      theme: this.loader.themeName,
      readOnly: this.readOnly(),
      automaticLayout: true,
      minimap: { enabled: this.minimap() },
      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: 12.5,
      lineHeight: 20,
      lineNumbers: this.lineNumbers() ? 'on' : 'off',
      wordWrap: this.wordWrap() ? 'on' : 'off',
      scrollBeyondLastLine: false,
      renderLineHighlight: 'line',
      tabSize: 2,
      insertSpaces: true,
      padding: { top: 12, bottom: 12 },
      fixedOverflowWidgets: true,
      smoothScrolling: true,
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
      ariaLabel: this.ariaLabel(),
      accessibilitySupport: 'auto',
      quickSuggestions: this.language() === 'json' || this.language() === 'yaml',
    });
    this.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () =>
      this.saveRequested.emit(),
    );
    this.model.onDidChangeContent(() => {
      if (this.applyingExternal || !this.model) return;
      this.value.set(this.model.getValue());
    });
    this.registerSchema(this.schema());
    this.state.set('ready');
    this.ready.emit(this.editor);
  }

  private registerSchema(schema: unknown): void {
    if (!this.model) return;
    const uri = `inmemory://mcpforge/schemas/${this.modelId}.json`;
    if (schema && this.language() === 'json') {
      this.schemaUri = uri;
      this.loader.registerJsonSchema({ uri, fileMatch: [this.model.uri.toString()], schema });
    } else if (this.schemaUri) {
      this.loader.unregisterJsonSchema(this.schemaUri);
      this.schemaUri = null;
    }
  }

  protected onFallbackInput(event: Event): void {
    this.value.set((event.target as HTMLTextAreaElement).value);
  }
}

function extensionFor(language: EditorLanguage): string {
  switch (language) {
    case 'json':
      return 'json';
    case 'yaml':
      return 'yaml';
    case 'python':
      return 'py';
    case 'typescript':
      return 'ts';
    case 'javascript':
      return 'js';
    case 'sql':
      return 'sql';
    case 'markdown':
      return 'md';
    default:
      return 'txt';
  }
}
