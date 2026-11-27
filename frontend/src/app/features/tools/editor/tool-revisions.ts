import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ToolsApi } from '../../../core/api/tools.api';
import type { Tool, ToolRevision } from '../../../core/models/api';
import type { ToolSpec } from '../../../core/models/manifest';
import { formatDateTime, formatRelative } from '../../../core/util/format';
import { prettyJson } from '../../../core/util/json';
import { DiffEditorComponent } from '../../../shared/editor/diff-editor';
import { BadgeComponent } from '../../../shared/ui/badge';
import { ButtonComponent } from '../../../shared/ui/button';
import { SkeletonComponent } from '../../../shared/ui/misc';
import { EmptyStateComponent, ErrorStateComponent } from '../../../shared/ui/states';

/** Revision history of a tool with a diff against the previous revision and restore. */
@Component({
  selector: 'mf-tool-revisions',
  imports: [
    DiffEditorComponent,
    BadgeComponent,
    ButtonComponent,
    SkeletonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
  ],
  host: { class: 'block' },
  template: `
    @if (revisions.isLoading() && !revisions.hasValue()) {
      <div class="space-y-2">
        @for (i of [1, 2, 3]; track i) {
          <mf-skeleton class="h-12 w-full" />
        }
      </div>
    } @else if (revisions.error()) {
      <mf-error-state
        [error]="revisions.error()"
        title="Revisions couldn’t be loaded"
        [compact]="true"
        (retry)="revisions.reload()"
      />
    } @else if (list().length === 0) {
      <mf-empty-state
        icon="history"
        title="No revisions yet"
        description="Every save creates a revision you can compare and restore."
        [compact]="true"
      />
    } @else {
      <div class="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
        <ol class="space-y-1" aria-label="Revisions">
          @for (rev of list(); track rev.revision) {
            <li>
              <button
                type="button"
                class="w-full rounded-md border px-3 py-2 text-left transition-colors duration-150"
                [class]="
                  rev.revision === selected()?.revision
                    ? 'border-accent/50 bg-accent/8'
                    : 'border-transparent hover:bg-elevated'
                "
                [attr.aria-current]="rev.revision === selected()?.revision ? 'true' : null"
                (click)="selectedRevision.set(rev.revision)"
              >
                <span class="flex items-center gap-2">
                  <span class="font-mono text-xs text-fg">r{{ rev.revision }}</span>
                  @if (rev.revision === tool().revision) {
                    <mf-badge tone="accent">current</mf-badge>
                  }
                  <span class="ml-auto text-2xs text-fg-subtle" [title]="dateTime(rev.createdAt)">{{
                    relative(rev.createdAt)
                  }}</span>
                </span>
                <span class="mt-0.5 block truncate text-xs text-fg-muted">{{
                  rev.changeNote || 'No change note'
                }}</span>
                @if (rev.createdBy; as by) {
                  <span class="block truncate text-2xs text-fg-subtle">{{ by.displayName }}</span>
                }
              </button>
            </li>
          }
        </ol>
        @if (selected(); as rev) {
          <div class="min-w-0">
            <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p class="text-xs text-fg-muted">
                @if (previous(); as prev) {
                  Changes from <span class="font-mono">r{{ prev.revision }}</span> to
                  <span class="font-mono">r{{ rev.revision }}</span>
                } @else {
                  First revision
                }
              </p>
              @if (rev.revision !== tool().revision) {
                <button
                  mfButton
                  size="sm"
                  icon="rotate-ccw"
                  type="button"
                  [disabled]="disabled()"
                  (click)="restore.emit(rev.spec)"
                >
                  Load into editor
                </button>
              }
            </div>
            <mf-diff-editor
              [original]="previousText()"
              [modified]="selectedText()"
              language="json"
              [height]="420"
            />
          </div>
        }
      </div>
    }
  `,
})
export class ToolRevisionsComponent {
  private readonly api = inject(ToolsApi);

  readonly projectId = input.required<string>();
  readonly tool = input.required<Tool>();
  readonly disabled = input(false);
  readonly restore = output<ToolSpec>();

  protected readonly revisions = rxResource({
    params: () => ({
      projectId: this.projectId(),
      toolId: this.tool().id,
      revision: this.tool().revision,
    }),
    stream: ({ params }) => this.api.revisions(params.projectId, params.toolId),
  });
  protected readonly list = computed<ToolRevision[]>(() =>
    this.revisions.hasValue() ? this.revisions.value() : [],
  );
  protected readonly selectedRevision = linkedSignal(() => this.list()[0]?.revision ?? null);
  protected readonly selected = computed(
    () => this.list().find((r) => r.revision === this.selectedRevision()) ?? null,
  );
  protected readonly previous = computed(() => {
    const rev = this.selected();
    if (!rev) return null;
    return this.list().find((r) => r.revision < rev.revision) ?? null;
  });
  protected readonly selectedText = computed(() =>
    prettyJson(stripApproval(this.selected()?.spec)),
  );
  protected readonly previousText = computed(() => {
    const prev = this.previous();
    return prev ? prettyJson(stripApproval(prev.spec)) : '';
  });

  protected dateTime = formatDateTime;
  protected relative = (iso: string) => formatRelative(iso);
}

function stripApproval(spec: ToolSpec | undefined): unknown {
  if (!spec) return null;
  const copy: Partial<ToolSpec> = { ...spec };
  delete copy.approval;
  return copy;
}
