import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { catchError, forkJoin, map, of, type Observable } from 'rxjs';
import { VersionsApi } from '../../../core/api/versions.api';
import type { FileChange, ServerVersion } from '../../../core/models/api';
import { DiffEditorComponent } from '../../../shared/editor/diff-editor';
import { BadgeComponent } from '../../../shared/ui/badge';
import { SelectComponent, type SelectOption } from '../../../shared/ui/form/select';
import { SkeletonComponent } from '../../../shared/ui/misc';
import { EmptyStateComponent, ErrorStateComponent } from '../../../shared/ui/states';
import { editorLanguageFor } from '../code/file-tree';

const CHANGE_TONE: Record<FileChange, 'success' | 'danger' | 'warning'> = {
  added: 'success',
  removed: 'danger',
  modified: 'warning',
};

/** File-level changes between two versions with a side-by-side Monaco diff. */
@Component({
  selector: 'mf-version-changes',
  imports: [
    DiffEditorComponent,
    BadgeComponent,
    SelectComponent,
    SkeletonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
  ],
  template: `
    @if (!baseOptions().length) {
      <mf-empty-state
        [compact]="true"
        icon="git-compare"
        title="Nothing to compare yet"
        description="This is the first version of the project. Later versions show what changed here."
      />
    } @else {
      <div class="mb-3 flex flex-wrap items-center gap-3">
        <mf-select
          class="w-56"
          size="sm"
          ariaLabel="Compare with"
          [options]="baseOptions()"
          [(value)]="base"
        />
        @if (diff.hasValue()) {
          <span class="text-xs text-fg-muted" data-testid="diff-summary">
            {{ counts().added }} added · {{ counts().modified }} modified ·
            {{ counts().removed }} removed
          </span>
        }
      </div>
      @if (diff.error()) {
        <mf-error-state [compact]="true" [error]="diff.error()" (retry)="diff.reload()" />
      } @else if (!diff.hasValue()) {
        <mf-skeleton class="h-64 w-full" />
      } @else if (!diff.value().files.length) {
        <mf-empty-state
          [compact]="true"
          icon="equal"
          title="No changes"
          description="Both versions generate identical files."
        />
      } @else {
        <div class="grid gap-3 lg:grid-cols-[260px_minmax(0,1fr)]">
          <ul
            class="max-h-[560px] space-y-0.5 overflow-y-auto rounded-lg border border-line bg-surface p-1.5"
            aria-label="Changed files"
          >
            @for (f of diff.value().files; track f.path) {
              <li>
                <button
                  type="button"
                  class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors"
                  [class]="
                    f.path === selectedPath()
                      ? 'bg-accent/12 text-fg'
                      : 'text-fg-muted hover:bg-elevated hover:text-fg'
                  "
                  [attr.aria-current]="f.path === selectedPath() || null"
                  (click)="selected.set(f.path)"
                >
                  <mf-badge [tone]="tone(f.change)">{{ f.change[0].toUpperCase() }}</mf-badge>
                  <span class="min-w-0 flex-1 truncate font-mono">{{ f.path }}</span>
                </button>
              </li>
            }
          </ul>
          <div class="min-w-0">
            @if (pair.error()) {
              <mf-error-state [compact]="true" [error]="pair.error()" (retry)="pair.reload()" />
            } @else if (pair.hasValue()) {
              <p class="mb-2 truncate font-mono text-xs text-fg-muted">{{ selectedPath() }}</p>
              <mf-diff-editor
                [original]="pair.value().original"
                [modified]="pair.value().modified"
                [language]="language()"
                [height]="520"
              />
            } @else {
              <mf-skeleton class="h-[520px] w-full" />
            }
          </div>
        </div>
      }
    }
  `,
})
export class VersionChangesComponent {
  private readonly api = inject(VersionsApi);

  readonly projectId = input.required<string>();
  readonly version = input.required<ServerVersion>();
  /** All versions of the project, newest first. */
  readonly versions = input.required<ServerVersion[]>();

  protected readonly older = computed(() =>
    this.versions().filter((v) => v.versionNumber < this.version().versionNumber),
  );
  protected readonly baseOptions = computed<SelectOption<string>[]>(() =>
    this.older().map((v) => ({
      value: v.id,
      label: `Compared with v${v.versionNumber} · ${v.semver}`,
    })),
  );
  protected readonly base = linkedSignal<string>(() => this.older()[0]?.id ?? '');
  protected readonly diff = rxResource({
    params: () =>
      this.base()
        ? { projectId: this.projectId(), a: this.base(), b: this.version().id }
        : undefined,
    stream: ({ params }) => this.api.diff(params.projectId, params.a, params.b),
  });
  protected readonly counts = computed(() => {
    const files = this.diff.hasValue() ? this.diff.value().files : [];
    return {
      added: files.filter((f) => f.change === 'added').length,
      modified: files.filter((f) => f.change === 'modified').length,
      removed: files.filter((f) => f.change === 'removed').length,
    };
  });
  protected readonly selected = linkedSignal<string | null>(() =>
    this.diff.hasValue() ? (this.diff.value().files[0]?.path ?? null) : null,
  );
  protected readonly selectedPath = computed(() => this.selected());
  private readonly selectedChange = computed(() =>
    this.diff.hasValue()
      ? this.diff.value().files.find((f) => f.path === this.selectedPath())
      : undefined,
  );
  protected readonly language = computed(() =>
    editorLanguageFor({ path: this.selectedPath() ?? '', size: 0 }),
  );

  protected readonly pair = rxResource({
    params: () => {
      const change = this.selectedChange();
      return change
        ? {
            projectId: this.projectId(),
            a: this.base(),
            b: this.version().id,
            path: change.path,
            change: change.change,
          }
        : undefined;
    },
    stream: ({ params }) =>
      forkJoin({
        original:
          params.change === 'added'
            ? of('')
            : this.content(params.projectId, params.a, params.path),
        modified:
          params.change === 'removed'
            ? of('')
            : this.content(params.projectId, params.b, params.path),
      }),
  });

  protected tone(change: FileChange) {
    return CHANGE_TONE[change];
  }

  private content(projectId: string, versionId: string, path: string): Observable<string> {
    return this.api.fileContent(projectId, versionId, path).pipe(
      map((f) => f.content),
      catchError(() => of('')),
    );
  }
}
