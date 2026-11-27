import {
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { rxResource, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { debounceTime } from 'rxjs';
import { ApiError } from '../../../core/api/api-error';
import { ProjectsApi } from '../../../core/api/projects.api';
import { ProjectContextService } from '../../../core/context/project-context.service';
import type { LintReport, ManifestResponse } from '../../../core/models/api';
import type { Manifest } from '../../../core/models/manifest';
import { ToastService } from '../../../core/notify/toast.service';
import { saveResponse } from '../../../core/util/download';
import { stableStringify } from '../../../core/util/json';
import {
  convertText,
  locatePath,
  parsePath,
  parseText,
  toText,
  type ManifestFormat,
} from '../../../core/util/manifest-text';
import { projectCapabilities } from '../../../core/util/roles';
import { CodeEditorComponent } from '../../../shared/editor/code-editor';
import {
  checkManifestText,
  MANIFEST_SCHEMA,
  manifestMarkers,
  type ManifestCheck,
} from '../../../shared/schema/manifest-validation';
import { type HasUnsavedChanges, warnOnUnload } from '../../../shared/unsaved-changes';
import { BadgeComponent } from '../../../shared/ui/badge';
import { ButtonComponent } from '../../../shared/ui/button';
import { CalloutComponent } from '../../../shared/ui/card';
import { ConfirmService } from '../../../shared/ui/dialog/confirm';
import { IconComponent } from '../../../shared/ui/icon/icon';
import { LintReportComponent } from '../../../shared/ui/lint-report';
import { SkeletonComponent } from '../../../shared/ui/misc';
import { ErrorStateComponent } from '../../../shared/ui/states';
import { SegmentedComponent, type SegmentOption } from '../../../shared/ui/tabs';
import { TooltipDirective } from '../../../shared/ui/tooltip';

const FORMATS: SegmentOption<ManifestFormat>[] = [
  { value: 'yaml', label: 'YAML' },
  { value: 'json', label: 'JSON' },
];
const EMPTY_CHECK: ManifestCheck = { manifest: null, parseError: null, problems: [] };

interface Baseline {
  manifest: Manifest;
  version: number;
}

@Component({
  selector: 'mf-builder-manifest-tab',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CalloutComponent,
    CodeEditorComponent,
    IconComponent,
    LintReportComponent,
    SkeletonComponent,
    ErrorStateComponent,
    SegmentedComponent,
    TooltipDirective,
  ],
  host: { '(window:beforeunload)': 'onBeforeUnload($event)' },
  template: `
    @if (loaded.error() && !baseline()) {
      <div class="mf-card">
        <mf-error-state
          [error]="loaded.error()"
          title="The manifest couldn’t be loaded"
          (retry)="loaded.reload()"
        />
      </div>
    } @else if (!baseline()) {
      <div class="mf-card space-y-3 p-4">
        <mf-skeleton class="h-8 w-64" />
        <mf-skeleton class="h-[420px] w-full" />
      </div>
    } @else {
      <div class="mb-3 flex flex-wrap items-center gap-2">
        <mf-segmented
          [options]="formats"
          [value]="format()"
          (valueChange)="switchFormat($event)"
          label="Manifest format"
        />
        <span
          class="ml-1 flex items-center gap-1.5 text-xs"
          [class]="statusClass()"
          role="status"
          data-testid="manifest-status"
        >
          <mf-icon [name]="statusIcon()" class="size-3.5" />
          {{ statusText() }}
        </span>
        <span class="ml-auto flex flex-wrap items-center gap-2">
          <button
            mfButton
            size="sm"
            variant="ghost"
            icon="file-up"
            type="button"
            [disabled]="!canEdit()"
            mfTooltip="Replace the editor contents with a .yaml or .json file"
            (click)="fileInput.click()"
          >
            Open file
          </button>
          <input
            #fileInput
            type="file"
            class="sr-only"
            tabindex="-1"
            aria-hidden="true"
            accept=".yaml,.yml,.json"
            (change)="openFile($event)"
          />
          <button
            mfButton
            size="sm"
            variant="ghost"
            icon="download"
            type="button"
            [loading]="downloading()"
            (click)="download()"
          >
            Download
          </button>
          <button
            mfButton
            size="sm"
            icon="list-checks"
            type="button"
            [loading]="validating()"
            [disabled]="!check().manifest"
            (click)="validate()"
            data-testid="validate-manifest"
          >
            Validate
          </button>
          @if (dirty()) {
            <button mfButton size="sm" variant="ghost" icon="undo" type="button" (click)="revert()">
              Revert
            </button>
          }
          <button
            mfButton
            size="sm"
            variant="primary"
            icon="save"
            type="button"
            [loading]="saving()"
            [disabled]="!canSave()"
            (click)="save()"
            data-testid="save-manifest"
          >
            Save manifest
          </button>
        </span>
      </div>

      @if (!canEdit()) {
        <mf-callout tone="info" class="mb-3"
          >You can read this manifest. Editing requires the Editor role on this project.</mf-callout
        >
      }
      @if (conflict()) {
        <mf-callout
          tone="danger"
          title="The project changed while you were editing"
          class="mb-3"
          data-testid="manifest-conflict"
        >
          Someone saved changes after you opened the manifest, so yours were not applied.
          <div class="mt-2 flex flex-wrap gap-2">
            <button mfButton size="sm" icon="refresh-cw" type="button" (click)="reloadLatest()">
              Load latest (discard mine)
            </button>
            <button mfButton size="sm" variant="danger" type="button" (click)="save(true)">
              Overwrite with mine
            </button>
          </div>
        </mf-callout>
      }
      @if (saveError(); as e) {
        <mf-callout tone="danger" [title]="e.title" class="mb-3">{{ e.detail }}</mf-callout>
      }

      <div class="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_360px]">
        <mf-code-editor
          [value]="text()"
          (valueChange)="text.set($event)"
          [language]="format()"
          [schema]="format() === 'json' ? schema : null"
          [markers]="markers()"
          [readOnly]="!canEdit()"
          [path]="'manifest.' + format()"
          height="calc(100dvh - 320px)"
          ariaLabel="Manifest editor"
          (saveRequested)="canSave() && save()"
          (ready)="editorReady.set(true)"
          class="min-h-[420px]"
        />
        <aside class="min-w-0 space-y-4" aria-label="Problems">
          <section class="mf-card p-4">
            <h3 class="mf-section-title mb-2 flex items-center gap-2">
              Schema
              @if (check().parseError) {
                <mf-badge tone="danger">syntax error</mf-badge>
              } @else if (check().problems.length) {
                <mf-badge tone="danger">{{ check().problems.length }}</mf-badge>
              } @else {
                <mf-badge tone="success">valid</mf-badge>
              }
            </h3>
            @if (check().parseError; as err) {
              <button
                type="button"
                class="w-full rounded-md bg-danger/8 px-2.5 py-2 text-left text-xs text-danger hover:bg-danger/12"
                (click)="editor()?.revealPosition(err.line, err.column)"
              >
                Line {{ err.line }}, column {{ err.column }}: {{ err.message }}
              </button>
            } @else if (check().problems.length) {
              <ul class="max-h-72 space-y-1 overflow-y-auto" data-testid="schema-problems">
                @for (p of check().problems.slice(0, 50); track $index) {
                  <li>
                    <button
                      type="button"
                      class="w-full rounded-md px-2 py-1.5 text-left hover:bg-elevated"
                      (click)="reveal(p.path)"
                    >
                      <span class="block font-mono text-2xs text-accent-text">{{ p.path }}</span>
                      <span class="block text-xs text-fg-muted">{{ p.message }}</span>
                    </button>
                  </li>
                }
              </ul>
            } @else {
              <p class="text-xs text-fg-subtle">
                Matches the MCPForge manifest schema ({{ apiVersion }}). Validate to run the
                generator’s lint rules too.
              </p>
            }
          </section>
          <section class="mf-card p-4">
            <h3 class="mf-section-title mb-2">Lint</h3>
            @if (lint(); as report) {
              @if (lintStale()) {
                <p class="mb-2 text-2xs text-fg-subtle">
                  From before your latest edits — validate again to refresh.
                </p>
              }
              <mf-lint-report
                [report]="report"
                [navigable]="true"
                [limit]="12"
                (pathClick)="reveal($event)"
              />
            } @else {
              <p class="text-xs text-fg-subtle">
                Validation checks naming, missing approvals, unsafe SQL, unused integrations and
                more.
              </p>
            }
          </section>
          <p class="px-1 text-2xs leading-relaxed text-fg-subtle">
            Saving replaces tools, resources, prompts, integrations and settings in one transaction.
            Changed write tools go back to pending approval. Comments aren’t kept — the manifest is
            stored as structured data.
          </p>
        </aside>
      </div>
    }
  `,
})
export class BuilderManifestTab implements HasUnsavedChanges {
  private readonly api = inject(ProjectsApi);
  private readonly context = inject(ProjectContextService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  readonly projectId = input.required<string>();
  /** Manifest path to reveal after loading, e.g. `tools[2].handler.statement`. */
  readonly path = input<string | undefined>();

  protected readonly formats = FORMATS;
  protected readonly schema = MANIFEST_SCHEMA;
  protected readonly apiVersion = 'mcpforge.dev/v1';
  protected readonly editor = viewChild(CodeEditorComponent);
  protected readonly canEdit = computed(
    () => projectCapabilities(this.context.current()?.myRole).canEdit,
  );

  protected readonly loaded = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.api.getManifest(params),
  });
  protected readonly baseline = linkedSignal<ManifestResponse | undefined, Baseline | null>({
    source: () => (this.loaded.hasValue() ? this.loaded.value() : undefined),
    computation: (response, previous) =>
      response
        ? { manifest: response.manifest, version: response.version }
        : (previous?.value ?? null),
  });
  protected readonly format = signal<ManifestFormat>('yaml');
  protected readonly text = linkedSignal<Baseline | null, string>({
    source: this.baseline,
    computation: (b, previous) =>
      b ? toText(b.manifest, untracked(this.format)) : (previous?.value ?? ''),
  });

  private readonly settledText = toSignal(toObservable(this.text).pipe(debounceTime(250)), {
    initialValue: '',
  });
  protected readonly check = computed(() => {
    const text = this.settledText();
    return text ? checkManifestText(text, this.format()) : EMPTY_CHECK;
  });
  protected readonly lint = signal<LintReport | null>(null);
  private readonly lintText = signal<string | null>(null);
  protected readonly lintStale = computed(() => this.lintText() !== this.text());
  protected readonly markers = computed(() =>
    manifestMarkers(
      this.settledText(),
      this.check(),
      this.lint() && !this.lintStale() ? this.lint()!.issues : [],
    ),
  );

  private readonly baselineText = computed(() => {
    const b = this.baseline();
    return b ? toText(b.manifest, this.format()) : '';
  });
  private readonly baselineKey = computed(() => stableStringify(this.baseline()?.manifest ?? null));
  protected readonly dirty = computed(() => {
    if (!this.baseline()) return false;
    const text = this.text();
    if (text === this.baselineText()) return false;
    const parsed = parseText(text, this.format());
    return !parsed.ok || stableStringify(parsed.value) !== this.baselineKey();
  });
  protected readonly editorReady = signal(false);
  protected readonly saving = signal(false);
  protected readonly validating = signal(false);
  protected readonly downloading = signal(false);
  protected readonly conflict = signal(false);
  protected readonly saveError = signal<ApiError | null>(null);
  protected readonly canSave = computed(
    () =>
      this.canEdit() &&
      this.dirty() &&
      !this.saving() &&
      this.settledText() === this.text() &&
      !!this.check().manifest &&
      !this.check().problems.length,
  );

  protected readonly statusIcon = computed(() =>
    this.check().parseError || this.check().problems.length
      ? 'circle-x'
      : this.dirty()
        ? 'circle-dot'
        : 'circle-check',
  );
  protected readonly statusClass = computed(() =>
    this.check().parseError || this.check().problems.length
      ? 'text-danger'
      : this.dirty()
        ? 'text-warning'
        : 'text-fg-muted',
  );
  protected readonly statusText = computed(() => {
    const c = this.check();
    if (c.parseError) return `Syntax error on line ${c.parseError.line}`;
    if (c.problems.length)
      return `${c.problems.length} schema ${c.problems.length === 1 ? 'problem' : 'problems'}`;
    const version = this.baseline()?.version;
    return this.dirty() ? 'Unsaved changes' : `Saved · revision ${version ?? '—'}`;
  });

  private revealedPath: string | null = null;

  constructor() {
    effect(() => {
      const path = this.path();
      if (!path || !this.editorReady() || !this.check().manifest || path === this.revealedPath)
        return;
      this.revealedPath = path;
      untracked(() => this.reveal(path));
    });
  }

  hasUnsavedChanges(): boolean {
    return this.dirty();
  }

  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    warnOnUnload(event, this.hasUnsavedChanges());
  }

  protected reveal(path: string): void {
    const range = locatePath(this.text(), parsePath(path));
    if (range)
      this.editor()?.revealPosition(
        range.start.line,
        range.start.column,
        range.end.line,
        range.end.column,
      );
    else this.toast.info('Path not found in the editor', path);
  }

  protected switchFormat(next: ManifestFormat): void {
    const current = this.format();
    if (next === current) return;
    const converted = convertText(this.text(), current, next);
    if (converted === null) {
      this.toast.warning(
        'Fix the syntax error first',
        'The manifest can only be converted once it parses.',
      );
      return;
    }
    const wasDirty = this.dirty();
    this.format.set(next);
    const b = this.baseline();
    this.text.set(!wasDirty && b ? toText(b.manifest, next) : converted);
  }

  protected openFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    void file.text().then((content) => {
      const format: ManifestFormat = /\.json$/i.test(file.name) ? 'json' : 'yaml';
      this.format.set(format);
      this.text.set(content);
      this.toast.info(`Loaded ${file.name}`, 'Review the changes, then save to apply them.');
    });
  }

  protected validate(): void {
    const manifest = this.check().manifest;
    if (!manifest) return;
    const text = this.text();
    this.validating.set(true);
    this.api.validate(this.projectId(), manifest).subscribe({
      next: (result) => {
        this.validating.set(false);
        this.lint.set(result.lint);
        this.lintText.set(text);
        if (result.valid)
          this.toast.success(
            'Manifest is valid',
            result.lint.warnings
              ? `${result.lint.warnings} warnings to review.`
              : 'No lint issues.',
          );
      },
      error: (err: unknown) => {
        this.validating.set(false);
        this.toast.apiError(err, 'Validation failed');
      },
    });
  }

  protected save(force = false): void {
    const manifest = this.check().manifest;
    const b = this.baseline();
    if (!manifest || !b) return;
    this.saving.set(true);
    this.saveError.set(null);
    this.api.putManifest(this.projectId(), manifest, force ? undefined : b.version).subscribe({
      next: (project) => {
        this.saving.set(false);
        this.conflict.set(false);
        this.toast.success(
          'Manifest saved',
          'Tools, resources, prompts, integrations and settings were updated.',
        );
        this.context.reload();
        this.loaded.reload();
        this.baseline.set({ manifest, version: project.version });
      },
      error: (err: unknown) => {
        this.saving.set(false);
        const e = ApiError.from(err);
        if (e.status === 409) this.conflict.set(true);
        else {
          this.saveError.set(e);
          if (e.lint) {
            this.lint.set(e.lint);
            this.lintText.set(this.text());
          }
        }
      },
    });
  }

  protected async revert(): Promise<void> {
    const ok = await this.confirm.confirm({
      title: 'Revert your edits?',
      message: 'The editor goes back to the last saved manifest.',
      confirmLabel: 'Revert',
      tone: 'danger',
    });
    const b = this.baseline();
    if (ok && b) this.text.set(toText(b.manifest, this.format()));
  }

  protected reloadLatest(): void {
    this.conflict.set(false);
    this.loaded.reload();
  }

  protected download(): void {
    const project = this.context.current();
    this.downloading.set(true);
    this.api.export(this.projectId(), this.format()).subscribe({
      next: (response) => {
        this.downloading.set(false);
        saveResponse(
          response,
          `${project?.slug ?? 'manifest'}.mcpforge.${this.format() === 'yaml' ? 'yaml' : 'json'}`,
        );
      },
      error: () => this.downloading.set(false),
    });
  }
}
