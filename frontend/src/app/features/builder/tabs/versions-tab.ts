import {
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { catchError, firstValueFrom, map, of, throwError } from 'rxjs';
import { AccessApi } from '../../../core/api/access.api';
import { ApiError } from '../../../core/api/api-error';
import { VersionsApi } from '../../../core/api/versions.api';
import { ProjectContextService } from '../../../core/context/project-context.service';
import type { RepositoryLink, ServerVersion } from '../../../core/models/api';
import { ToastService } from '../../../core/notify/toast.service';
import { saveResponse } from '../../../core/util/download';
import { formatBytes, formatDateTime, formatRelative, shortHash } from '../../../core/util/format';
import { toText } from '../../../core/util/manifest-text';
import { projectCapabilities, ROLE_HINT } from '../../../core/util/roles';
import { versionStatusView } from '../../../core/util/status';
import { CodeEditorComponent } from '../../../shared/editor/code-editor';
import { BadgeComponent } from '../../../shared/ui/badge';
import { ButtonComponent } from '../../../shared/ui/button';
import { CalloutComponent, CardComponent } from '../../../shared/ui/card';
import { ConfirmService } from '../../../shared/ui/dialog/confirm';
import { DialogService } from '../../../shared/ui/dialog/dialog.service';
import { LintReportComponent } from '../../../shared/ui/lint-report';
import { SkeletonComponent } from '../../../shared/ui/misc';
import { EmptyStateComponent, ErrorStateComponent } from '../../../shared/ui/states';
import { TabsComponent, type TabItem } from '../../../shared/ui/tabs';
import { TooltipDirective } from '../../../shared/ui/tooltip';
import { FileBrowserComponent } from '../code/file-browser';
import {
  bumpPatch,
  GenerateDialogComponent,
  type GenerateDialogData,
} from '../versions/generate-dialog';
import { RepositoryPanelComponent } from '../versions/repository-panel';
import { VersionReviewDialogComponent, type ReviewDialogData } from '../versions/review-dialog';
import { VersionChangesComponent } from '../versions/version-changes';

type DetailTab = 'files' | 'changes' | 'lint' | 'manifest';

@Component({
  selector: 'mf-builder-versions-tab',
  imports: [
    RouterLink,
    CodeEditorComponent,
    BadgeComponent,
    ButtonComponent,
    CalloutComponent,
    CardComponent,
    LintReportComponent,
    SkeletonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    TabsComponent,
    TooltipDirective,
    FileBrowserComponent,
    RepositoryPanelComponent,
    VersionChangesComponent,
  ],
  template: `
    <div class="grid gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
      <aside class="min-w-0 space-y-4">
        <mf-card
          [padded]="false"
          title="Versions"
          icon="git-branch"
          description="Immutable snapshots of generated code."
        >
          <button
            mfButton
            size="sm"
            variant="primary"
            icon="hammer"
            type="button"
            cardActions
            [disabled]="!caps().canEdit"
            (click)="openGenerate()"
            data-testid="generate-version"
          >
            Generate
          </button>
          @if (versions.error() && !rows().length) {
            <mf-error-state
              [compact]="true"
              [error]="versions.error()"
              (retry)="versions.reload()"
            />
          } @else if (!versions.hasValue() && !rows().length) {
            <div class="space-y-2 p-3">
              @for (i of [1, 2, 3]; track i) {
                <mf-skeleton class="h-12 w-full" />
              }
            </div>
          } @else if (!rows().length) {
            <mf-empty-state
              [compact]="true"
              icon="git-branch"
              title="No versions yet"
              description="Generate one to get runnable code you can test in the sandbox and later deploy."
            >
              <button
                mfButton
                size="sm"
                variant="primary"
                icon="hammer"
                type="button"
                [disabled]="!caps().canEdit"
                (click)="openGenerate()"
              >
                Generate first version
              </button>
            </mf-empty-state>
          } @else {
            <ul
              class="max-h-[560px] divide-y divide-line overflow-y-auto"
              data-testid="version-list"
            >
              @for (v of rows(); track v.id) {
                @let st = status(v);
                <li>
                  <button
                    type="button"
                    class="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors"
                    [class]="v.id === selectedId() ? 'bg-accent/8' : 'hover:bg-elevated/60'"
                    [attr.aria-current]="v.id === selectedId() || null"
                    (click)="select(v.id)"
                  >
                    <span class="mt-0.5 font-mono text-xs text-fg-subtle tabular-nums"
                      >v{{ v.versionNumber }}</span
                    >
                    <span class="min-w-0 flex-1">
                      <span class="flex flex-wrap items-center gap-2">
                        <span class="font-mono text-[13px] font-medium text-fg">{{
                          v.semver
                        }}</span>
                        <mf-badge [tone]="st.tone" [dot]="true">{{ st.label }}</mf-badge>
                      </span>
                      <span class="mt-0.5 block text-xs text-fg-subtle"
                        >{{ v.toolCount }} tools · {{ relative(v.createdAt) }}</span
                      >
                    </span>
                  </button>
                </li>
              }
            </ul>
          }
        </mf-card>
        <mf-repository-panel
          [projectId]="projectId()"
          [canEdit]="caps().canEdit"
          [(link)]="repoLink"
          [loadError]="repo.error()"
          (retry)="repo.reload()"
        />
      </aside>

      <section class="min-w-0" aria-label="Version details">
        @if (detail.error()) {
          <div class="mf-card">
            <mf-error-state
              [error]="detail.error()"
              title="This version couldn’t be loaded"
              (retry)="detail.reload()"
            />
          </div>
        } @else if (detail.hasValue()) {
          @let d = detail.value();
          @let st = status(d);
          <div class="mf-card p-4 sm:p-5" data-testid="version-detail">
            <div class="flex flex-wrap items-start justify-between gap-4">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <h2 class="text-lg font-semibold tracking-tight text-fg">
                    Version <span class="font-mono">{{ d.semver }}</span>
                  </h2>
                  <mf-badge [tone]="st.tone" [dot]="true" size="md">{{ st.label }}</mf-badge>
                </div>
                <p class="mt-1 text-xs text-fg-muted">
                  v{{ d.versionNumber }} ·
                  {{ d.language === 'typescript' ? 'TypeScript' : 'Python' }} ·
                  {{ d.toolCount }} tools · {{ d.fileCount }} files · {{ bytes(d.artifactSize) }} ·
                  <span class="font-mono" [mfTooltip]="d.manifestHash">{{
                    hash(d.manifestHash)
                  }}</span>
                </p>
                <p class="mt-1 text-xs text-fg-subtle">
                  Generated {{ d.createdBy ? 'by ' + d.createdBy.displayName + ' ' : ''
                  }}{{ dateTime(d.createdAt) }}
                  @if (d.approvedAt) {
                    · {{ d.status === 'REJECTED' ? 'Rejected' : 'Approved' }} by
                    {{ d.approvedBy?.displayName ?? 'an admin' }} {{ relative(d.approvedAt) }}
                  }
                </p>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <a
                  mfButton
                  size="sm"
                  icon="play"
                  [routerLink]="['/projects', projectId(), 'builder', 'server']"
                  [queryParams]="{ version: d.id }"
                  [class.pointer-events-none]="!caps().canOperate"
                  data-testid="run-version"
                  >Run in sandbox</a
                >
                <button
                  mfButton
                  size="sm"
                  variant="ghost"
                  icon="download"
                  type="button"
                  [loading]="downloading()"
                  (click)="download(d)"
                >
                  Download .zip
                </button>
                @if (d.status === 'APPROVED') {
                  <a
                    mfButton
                    size="sm"
                    variant="primary"
                    icon="rocket"
                    routerLink="/deployments"
                    [queryParams]="{ new: 1, version: d.id }"
                    data-testid="deploy-version"
                    >Deploy</a
                  >
                }
                @if (d.status === 'APPROVED' && repoLink()) {
                  <button
                    mfButton
                    size="sm"
                    variant="ghost"
                    icon="git-pull-request"
                    type="button"
                    [loading]="pushing()"
                    [disabled]="!caps().canEdit"
                    (click)="push(d)"
                  >
                    Push to GitHub
                  </button>
                }
                @if (d.status === 'GENERATED' || d.status === 'REJECTED') {
                  <button
                    mfButton
                    size="sm"
                    variant="primary"
                    icon="badge-check"
                    type="button"
                    [disabled]="!caps().isAdmin"
                    [mfTooltip]="caps().isAdmin ? null : approveHint"
                    (click)="review(d, 'approve')"
                    data-testid="approve-version"
                  >
                    Approve
                  </button>
                }
                @if (d.status === 'GENERATED') {
                  <button
                    mfButton
                    size="sm"
                    variant="ghost"
                    icon="ban"
                    type="button"
                    [disabled]="!caps().isAdmin"
                    (click)="review(d, 'reject')"
                  >
                    Reject
                  </button>
                }
              </div>
            </div>

            @if (d.changelog) {
              <p
                class="mt-4 rounded-md border border-line bg-surface px-3 py-2 text-[13px] whitespace-pre-line text-fg-muted"
              >
                {{ d.changelog }}
              </p>
            }
            @if (d.approvalNote) {
              <p class="mt-2 text-xs text-fg-subtle">Review note: “{{ d.approvalNote }}”</p>
            }
            @if (d.status === 'GENERATED') {
              <mf-callout tone="warning" class="mt-4" data-testid="unapproved-banner">
                Not approved yet. You can run it in the sandbox to test it, but deployments and
                GitHub pushes need a project admin to approve this version.
              </mf-callout>
            }
            @if (lastPush(); as p) {
              <mf-callout tone="success" class="mt-4" title="Pushed to GitHub">
                Commit <span class="font-mono">{{ sha(p.commitSha) }}</span> —
                <a class="mf-link" [href]="p.commitUrl" target="_blank" rel="noopener noreferrer"
                  >view on GitHub</a
                >
              </mf-callout>
            }
            @if (d.excludedTools.length) {
              <mf-callout
                tone="neutral"
                class="mt-4"
                [title]="d.excludedTools.length + ' tools left out of this version'"
              >
                <ul class="space-y-0.5">
                  @for (t of d.excludedTools; track t.name) {
                    <li>
                      <span class="font-mono text-fg">{{ t.name }}</span> — {{ t.reason }}
                    </li>
                  }
                </ul>
              </mf-callout>
            }
          </div>

          <mf-tabs
            class="mt-4"
            [tabs]="detailTabs()"
            [(active)]="detailTab"
            label="Version sections"
          />
          <div class="mt-4">
            @switch (detailTab()) {
              @case ('files') {
                <mf-file-browser [files]="d.files" [loader]="loader()" />
              }
              @case ('changes') {
                <mf-version-changes [projectId]="projectId()" [version]="d" [versions]="rows()" />
              }
              @case ('lint') {
                <div class="mf-card p-4">
                  @if (d.lint.issues.length) {
                    <mf-lint-report [report]="d.lint" [limit]="50" />
                  } @else {
                    <p class="text-[13px] text-fg-muted">
                      No lint issues — the generator found nothing to flag.
                    </p>
                  }
                </div>
              }
              @case ('manifest') {
                <mf-code-editor
                  [value]="manifestText()"
                  language="yaml"
                  [readOnly]="true"
                  [height]="560"
                  ariaLabel="Manifest of this version"
                  [path]="'version-' + d.versionNumber + '.yaml'"
                />
              }
            }
          </div>
        } @else if (selectedId()) {
          <div class="mf-card space-y-3 p-5">
            <mf-skeleton class="h-6 w-56" />
            <mf-skeleton class="h-4 w-80 max-w-full" />
            <mf-skeleton class="h-72 w-full" />
          </div>
        } @else if (versions.hasValue()) {
          <div class="mf-card p-6">
            <h3 class="text-[15px] font-semibold text-fg">How versions work</h3>
            <ol class="mt-3 list-decimal space-y-1.5 pl-5 text-[13px] text-fg-muted">
              <li>
                Generate a version — MCPForge freezes the manifest and produces a complete server
                project.
              </li>
              <li>Run it in the sandbox and try its tools in the Playground.</li>
              <li>A project admin reviews the code and approves it.</li>
              <li>Deploy the approved version or push it to GitHub.</li>
            </ol>
          </div>
        }
      </section>
    </div>
  `,
})
export class BuilderVersionsTab {
  private readonly api = inject(VersionsApi);
  private readonly access = inject(AccessApi);
  private readonly context = inject(ProjectContextService);
  private readonly dialogs = inject(DialogService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  readonly projectId = input.required<string>();
  /** `?version=` selects a version. */
  readonly version = input<string | undefined>();
  /** `?generate=1` opens the generate dialog. */
  readonly generate = input<string | undefined>();

  protected readonly approveHint = ROLE_HINT.admin;
  protected readonly bytes = formatBytes;
  protected readonly relative = (iso?: string) => formatRelative(iso);
  protected readonly dateTime = (iso?: string) => formatDateTime(iso);
  protected readonly hash = (h: string) => shortHash(h, 12);
  protected readonly sha = (s: string) => shortHash(s, 7);
  protected readonly status = (v: ServerVersion) => versionStatusView(v.status);
  protected readonly caps = computed(() => projectCapabilities(this.context.current()?.myRole));

  protected readonly versions = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.api.list(params),
  });
  protected readonly rows = linkedSignal<ServerVersion[]>(() =>
    this.versions.hasValue() ? this.versions.value() : [],
  );
  protected readonly selectedId = linkedSignal<string | null>(() => {
    const wanted = this.version();
    const rows = this.rows();
    return wanted && rows.some((v) => v.id === wanted) ? wanted : (rows[0]?.id ?? null);
  });
  protected readonly detail = rxResource({
    params: () => {
      const id = this.selectedId();
      return id ? { projectId: this.projectId(), versionId: id } : undefined;
    },
    stream: ({ params }) => this.api.get(params.projectId, params.versionId),
  });
  protected readonly detailTab = signal<DetailTab>('files');
  protected readonly detailTabs = computed<TabItem<DetailTab>[]>(() => {
    const d = this.detail.hasValue() ? this.detail.value() : null;
    return [
      { id: 'files', label: 'Files', icon: 'files', badge: d?.fileCount ?? null },
      { id: 'changes', label: 'Changes', icon: 'git-compare' },
      {
        id: 'lint',
        label: 'Lint',
        icon: 'list-checks',
        badge: d ? d.lint.errors + d.lint.warnings || null : null,
      },
      { id: 'manifest', label: 'Manifest', icon: 'file-code' },
    ];
  });
  protected readonly loader = computed(() => {
    const projectId = this.projectId();
    const versionId = this.selectedId();
    return (path: string) =>
      versionId
        ? this.api.fileContent(projectId, versionId, path).pipe(map((f) => f.content))
        : of('');
  });
  protected readonly manifestText = computed(() =>
    this.detail.hasValue() ? toText(this.detail.value().manifest, 'yaml') : '',
  );

  protected readonly repo = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) =>
      this.access
        .repository(params)
        .pipe(
          catchError((err: unknown) =>
            err instanceof ApiError && err.status === 404 ? of(null) : throwError(() => err),
          ),
        ),
  });
  protected readonly repoLink = linkedSignal<RepositoryLink | null | undefined>(() =>
    this.repo.hasValue() ? this.repo.value() : undefined,
  );

  protected readonly downloading = signal(false);
  protected readonly pushing = signal(false);
  protected readonly lastPush = linkedSignal<
    string | null,
    { commitSha: string; commitUrl: string } | null
  >({ source: this.selectedId, computation: () => null });
  private generateOpened = false;

  constructor() {
    effect(() => {
      if (!this.generate() || !this.versions.hasValue() || this.generateOpened) return;
      this.generateOpened = true;
      untracked(() => void this.openGenerate(true));
    });
  }

  protected select(id: string): void {
    this.selectedId.set(id);
    void this.router.navigate([], {
      queryParams: { version: id, generate: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected async openGenerate(fromLink = false): Promise<void> {
    if (!this.caps().canEdit) {
      if (fromLink) this.toast.info('Generating versions requires the Editor role');
      return;
    }
    const rows = this.rows();
    const latest = rows[0]?.semver ?? this.context.current()?.settings.metadata.version;
    const ref = this.dialogs.open<ServerVersion, GenerateDialogData, GenerateDialogComponent>(
      GenerateDialogComponent,
      {
        width: '560px',
        data: {
          projectId: this.projectId(),
          suggestedSemver: rows.length ? bumpPatch(latest) : (latest ?? '0.1.0'),
          takenSemvers: rows.map((v) => v.semver),
        },
      },
    );
    const created = await firstValueFrom(ref.closed);
    if (fromLink)
      void this.router.navigate([], {
        queryParams: { generate: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    if (!created) return;
    this.rows.update((list) => [created, ...list]);
    this.select(created.id);
    this.versions.reload();
    this.context.reload();
  }

  protected async review(version: ServerVersion, decision: 'approve' | 'reject'): Promise<void> {
    const ref = this.dialogs.open<ServerVersion, ReviewDialogData, VersionReviewDialogComponent>(
      VersionReviewDialogComponent,
      {
        width: '520px',
        data: { projectId: this.projectId(), version, decision },
      },
    );
    const updated = await firstValueFrom(ref.closed);
    if (!updated) return;
    this.versions.reload();
    this.detail.reload();
    this.context.reload();
  }

  protected download(version: ServerVersion): void {
    const slug = this.context.current()?.slug ?? 'mcp-server';
    this.downloading.set(true);
    this.api.download(this.projectId(), version.id).subscribe({
      next: (response) => {
        this.downloading.set(false);
        saveResponse(response, `${slug}-${version.semver}.zip`);
      },
      error: () => this.downloading.set(false),
    });
  }

  protected async push(version: ServerVersion): Promise<void> {
    const repo = this.repoLink();
    if (!repo) return;
    const name = this.context.current()?.name ?? 'MCP server';
    const ok = await this.confirm.confirm({
      title: `Push ${version.semver} to GitHub?`,
      message: `Creates one commit on ${repo.repository}@${repo.branch}${repo.directory ? ` in ${repo.directory}/` : ''} with the generated files.`,
      confirmLabel: 'Push commit',
    });
    if (!ok) return;
    this.pushing.set(true);
    this.api
      .push(this.projectId(), version.id, `${name} ${version.semver} (generated by MCPForge)`)
      .subscribe({
        next: (result) => {
          this.pushing.set(false);
          this.lastPush.set(result);
          this.toast.success(
            'Pushed to GitHub',
            `Commit ${shortHash(result.commitSha, 7)} on ${repo.branch}.`,
          );
          this.repo.reload();
        },
        error: (err: unknown) => {
          this.pushing.set(false);
          this.toast.apiError(err, 'Push failed');
        },
      });
  }
}
