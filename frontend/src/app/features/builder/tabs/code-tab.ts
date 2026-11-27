import { Component, computed, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { VersionsApi } from '../../../core/api/versions.api';
import { formatBytes, shortHash } from '../../../core/util/format';
import { BadgeComponent } from '../../../shared/ui/badge';
import { ButtonComponent } from '../../../shared/ui/button';
import { CalloutComponent } from '../../../shared/ui/card';
import { LintReportComponent } from '../../../shared/ui/lint-report';
import { SkeletonComponent } from '../../../shared/ui/misc';
import { ErrorStateComponent } from '../../../shared/ui/states';
import { FileBrowserComponent } from '../code/file-browser';

@Component({
  selector: 'mf-builder-code-tab',
  imports: [
    RouterLink,
    BadgeComponent,
    ButtonComponent,
    CalloutComponent,
    LintReportComponent,
    SkeletonComponent,
    ErrorStateComponent,
    FileBrowserComponent,
  ],
  template: `
    <div class="mb-4 flex flex-wrap items-start justify-between gap-3">
      <p class="max-w-2xl text-[13px] leading-relaxed text-fg-muted">
        A live preview of the server MCPForge generates from this project right now. Nothing is
        stored — generate a version to freeze the code, review it and run it.
      </p>
      <div class="flex items-center gap-2">
        <button
          mfButton
          size="sm"
          icon="refresh-cw"
          type="button"
          [loading]="preview.isLoading()"
          (click)="preview.reload()"
          data-testid="refresh-preview"
        >
          Refresh
        </button>
        <a
          mfButton
          size="sm"
          variant="primary"
          icon="git-branch"
          [routerLink]="['/projects', projectId(), 'builder', 'versions']"
          [queryParams]="{ generate: 1 }"
          >Generate version</a
        >
      </div>
    </div>

    @if (preview.error() && !preview.hasValue()) {
      <div class="mf-card">
        <mf-error-state
          [error]="preview.error()"
          title="The preview couldn’t be generated"
          (retry)="preview.reload()"
        />
      </div>
    } @else if (preview.hasValue()) {
      @let p = preview.value();
      <div
        class="mb-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-fg-muted"
        data-testid="preview-summary"
      >
        <mf-badge tone="accent">{{
          p.summary.language === 'typescript' ? 'TypeScript' : 'Python'
        }}</mf-badge>
        <span
          ><strong class="font-semibold text-fg tabular-nums">{{ p.summary.toolCount }}</strong>
          tools</span
        >
        <span
          ><strong class="font-semibold text-fg tabular-nums">{{ p.summary.resourceCount }}</strong>
          resources</span
        >
        <span
          ><strong class="font-semibold text-fg tabular-nums">{{ p.summary.promptCount }}</strong>
          prompts</span
        >
        <span
          ><strong class="font-semibold text-fg tabular-nums">{{ p.summary.fileCount }}</strong>
          files · {{ bytes(p.summary.totalBytes) }}</span
        >
        <span class="font-mono text-2xs text-fg-subtle"
          >manifest {{ hash(p.summary.manifestHash) }}</span
        >
      </div>

      @if (p.summary.excludedTools.length) {
        <mf-callout
          tone="warning"
          [title]="p.summary.excludedTools.length + ' tools are not included'"
          class="mb-4"
          data-testid="excluded-tools"
        >
          <ul class="mt-1 space-y-0.5">
            @for (t of p.summary.excludedTools; track t.name) {
              <li>
                <span class="font-mono text-fg">{{ t.name }}</span> — {{ t.reason }}
              </li>
            }
          </ul>
          <p class="mt-2">
            Write and destructive tools are exposed only once a project admin approves them;
            disabled tools are always left out.
          </p>
        </mf-callout>
      }
      @if (p.lint.errors || p.lint.warnings) {
        <div class="mb-4 mf-card p-4">
          @if (p.lint.errors) {
            <p class="mb-2 text-xs text-danger">
              Generating a version fails until the errors below are fixed.
            </p>
          }
          <mf-lint-report [report]="p.lint" [limit]="5" />
        </div>
      }
      <mf-file-browser [files]="p.files" [contents]="contents()" />
    } @else {
      <div class="space-y-3">
        <mf-skeleton class="h-5 w-96 max-w-full" />
        <div
          class="grid gap-0 overflow-hidden rounded-lg border border-line lg:grid-cols-[260px_minmax(0,1fr)]"
        >
          <div class="space-y-2 border-r border-line p-3">
            @for (i of [1, 2, 3, 4, 5, 6]; track i) {
              <mf-skeleton class="h-4 w-3/4" />
            }
          </div>
          <div class="space-y-2 p-4">
            <mf-skeleton class="h-3 w-1/3" /><mf-skeleton class="h-3 w-1/2" /><mf-skeleton
              class="h-[420px] w-full"
            />
          </div>
        </div>
      </div>
    }
  `,
})
export class BuilderCodeTab {
  private readonly api = inject(VersionsApi);
  readonly projectId = input.required<string>();

  protected readonly bytes = formatBytes;
  protected readonly hash = (h: string) => shortHash(h, 12);
  protected readonly preview = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.api.preview(params),
  });
  protected readonly contents = computed(() => {
    const files = this.preview.hasValue() ? this.preview.value().files : [];
    return Object.fromEntries(files.map((f) => [f.path, f.content]));
  });
}
