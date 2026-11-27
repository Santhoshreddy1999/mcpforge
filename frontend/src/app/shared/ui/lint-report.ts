import { Component, computed, input, output, signal } from '@angular/core';
import type { LintIssue, LintReport } from '../../core/models/api';
import { IconComponent } from './icon/icon';

const SEVERITY_ORDER: Record<LintIssue['severity'], number> = { error: 0, warning: 1, info: 2 };

/**
 * Lint issues from the generator. Paths such as `tools[2].input.properties.date` are
 * clickable so editors can reveal the offending node.
 */
@Component({
  selector: 'mf-lint-report',
  imports: [IconComponent],
  host: { class: 'block' },
  template: `
    @if (sorted().length === 0) {
      <p class="flex items-center gap-2 text-[13px] text-success" data-testid="lint-clean">
        <mf-icon name="circle-check" class="size-4" /> No lint issues. The manifest is ready to
        generate.
      </p>
    } @else {
      <div class="mb-2 flex flex-wrap items-center gap-3 text-xs">
        <span class="inline-flex items-center gap-1.5 text-danger"
          ><mf-icon name="circle-x" class="size-3.5" /> {{ counts().error }} errors</span
        >
        <span class="inline-flex items-center gap-1.5 text-warning"
          ><mf-icon name="triangle-alert" class="size-3.5" /> {{ counts().warning }} warnings</span
        >
        @if (counts().info) {
          <span class="inline-flex items-center gap-1.5 text-info"
            ><mf-icon name="info" class="size-3.5" /> {{ counts().info }} info</span
          >
        }
        @if (sorted().length > limit() && !expanded()) {
          <button type="button" class="mf-link ml-auto" (click)="expanded.set(true)">
            Show all {{ sorted().length }}
          </button>
        }
      </div>
      <ul
        class="divide-y divide-line overflow-hidden rounded-md border border-line"
        data-testid="lint-issues"
      >
        @for (issue of visible(); track $index) {
          <li class="flex gap-2.5 bg-surface px-3 py-2.5">
            <mf-icon
              [name]="
                issue.severity === 'error'
                  ? 'circle-x'
                  : issue.severity === 'warning'
                    ? 'triangle-alert'
                    : 'info'
              "
              class="mt-0.5 size-3.5"
              [class]="
                issue.severity === 'error'
                  ? 'text-danger'
                  : issue.severity === 'warning'
                    ? 'text-warning'
                    : 'text-info'
              "
            />
            <div class="min-w-0 flex-1">
              <p class="text-[13px] text-fg">{{ issue.message }}</p>
              <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs">
                @if (issue.path) {
                  @if (navigable()) {
                    <button
                      type="button"
                      class="rounded-xs font-mono text-accent-text hover:underline"
                      [attr.aria-label]="'Go to ' + issue.path"
                      (click)="pathClick.emit(issue.path)"
                    >
                      {{ issue.path }}
                    </button>
                  } @else {
                    <span class="font-mono text-fg-muted">{{ issue.path }}</span>
                  }
                }
                <span class="font-mono text-fg-subtle">{{ issue.code }}</span>
              </div>
              @if (issue.hint) {
                <p class="mt-1 text-xs text-fg-muted">{{ issue.hint }}</p>
              }
            </div>
          </li>
        }
      </ul>
    }
  `,
})
export class LintReportComponent {
  readonly report = input<LintReport | null | undefined>(null);
  readonly issues = input<LintIssue[] | null>(null);
  readonly navigable = input(false);
  readonly limit = input(8);
  readonly pathClick = output<string>();

  protected readonly expanded = signal(false);

  protected readonly sorted = computed(() => {
    const list = this.issues() ?? this.report()?.issues ?? [];
    return [...list].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  });

  protected readonly visible = computed(() =>
    this.expanded() ? this.sorted() : this.sorted().slice(0, this.limit()),
  );

  protected readonly counts = computed(() => {
    const c = { error: 0, warning: 0, info: 0 };
    for (const issue of this.sorted()) c[issue.severity]++;
    return c;
  });
}
