import {
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  model,
  output,
  signal,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { AccessApi } from '../../../core/api/access.api';
import { ApiError } from '../../../core/api/api-error';
import { CredentialsApi } from '../../../core/api/credentials.api';
import type { RepositoryLink } from '../../../core/models/api';
import { ToastService } from '../../../core/notify/toast.service';
import { formatRelative, shortHash } from '../../../core/util/format';
import { ButtonComponent } from '../../../shared/ui/button';
import { CardComponent } from '../../../shared/ui/card';
import { ConfirmService } from '../../../shared/ui/dialog/confirm';
import { InputComponent } from '../../../shared/ui/form/input';
import { SelectComponent, type SelectOption } from '../../../shared/ui/form/select';
import { SkeletonComponent } from '../../../shared/ui/misc';
import { ErrorStateComponent } from '../../../shared/ui/states';

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** Links the project to a GitHub repository so approved versions can be pushed as commits. */
@Component({
  selector: 'mf-repository-panel',
  imports: [
    ButtonComponent,
    CardComponent,
    InputComponent,
    SelectComponent,
    SkeletonComponent,
    ErrorStateComponent,
  ],
  template: `
    <mf-card
      title="GitHub repository"
      icon="git-branch"
      description="Push approved versions as commits."
    >
      @if (loadError()) {
        <mf-error-state [compact]="true" [error]="loadError()" (retry)="retry.emit()" />
      } @else if (link() === undefined) {
        <mf-skeleton class="h-16 w-full" />
      } @else if (link(); as repo) {
        <dl class="space-y-2 text-xs" data-testid="repository-link">
          <div class="flex justify-between gap-3">
            <dt class="text-fg-subtle">Repository</dt>
            <dd class="truncate font-mono text-fg">{{ repo.repository }}</dd>
          </div>
          <div class="flex justify-between gap-3">
            <dt class="text-fg-subtle">Branch</dt>
            <dd class="font-mono text-fg">{{ repo.branch }}</dd>
          </div>
          <div class="flex justify-between gap-3">
            <dt class="text-fg-subtle">Directory</dt>
            <dd class="font-mono text-fg">{{ repo.directory || '/' }}</dd>
          </div>
          <div class="flex justify-between gap-3">
            <dt class="text-fg-subtle">Last push</dt>
            <dd class="text-fg">
              @if (repo.lastCommitSha) {
                <span class="font-mono">{{ sha(repo.lastCommitSha) }}</span> ·
                {{ relative(repo.lastPushedAt) }}
              } @else {
                Never
              }
            </dd>
          </div>
        </dl>
        <button
          mfButton
          size="sm"
          variant="ghost"
          icon="unplug"
          type="button"
          class="mt-3"
          [disabled]="!canEdit()"
          (click)="unlink()"
        >
          Unlink
        </button>
      } @else {
        <div class="space-y-3">
          <mf-input
            label="Repository"
            [mono]="true"
            placeholder="acme/bike-manager-mcp"
            [(value)]="repository"
            [error]="attempted() && !validRepo() ? 'Use owner/name.' : null"
          />
          <div class="grid grid-cols-2 gap-3">
            <mf-input label="Branch" [mono]="true" [(value)]="branch" />
            <mf-input
              label="Directory"
              [optional]="true"
              [mono]="true"
              placeholder="servers/bike"
              [(value)]="directory"
            />
          </div>
          <mf-select
            label="Token"
            [options]="credentialOptions()"
            [(value)]="credentialId"
            placeholder="Choose a stored secret"
            hint="A GitHub token with contents: write, stored as a secret."
            [error]="attempted() && !credentialId() ? 'Choose the secret holding the token.' : null"
          />
          @if (error(); as e) {
            <p class="mf-field-error">{{ e }}</p>
          }
          <button
            mfButton
            size="sm"
            variant="primary"
            icon="link"
            type="button"
            [loading]="saving()"
            [disabled]="!canEdit()"
            (click)="save()"
          >
            Link repository
          </button>
        </div>
      }
    </mf-card>
  `,
})
export class RepositoryPanelComponent {
  private readonly access = inject(AccessApi);
  private readonly credentialsApi = inject(CredentialsApi);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  readonly projectId = input.required<string>();
  readonly canEdit = input(false);
  /** `undefined` while loading, `null` when the project has no repository. */
  readonly link = model<RepositoryLink | null | undefined>(undefined);
  readonly loadError = input<unknown>(null);
  readonly retry = output<void>();

  protected readonly sha = (s: string) => shortHash(s, 7);
  protected readonly relative = (iso?: string) => formatRelative(iso);

  private readonly credentials = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.credentialsApi.list(params),
    defaultValue: [],
  });
  protected readonly credentialOptions = computed<SelectOption<string>[]>(() =>
    (this.credentials.hasValue() ? this.credentials.value() : []).map((c) => ({
      value: c.id,
      label: `${c.name} (${c.envVar})`,
    })),
  );

  protected readonly repository = signal('');
  protected readonly branch = signal('main');
  protected readonly directory = signal('');
  protected readonly credentialId = linkedSignal<string>(
    () => this.credentialOptions().find((o) => /GITHUB/i.test(o.label))?.value ?? '',
  );
  protected readonly attempted = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly validRepo = computed(() => REPO_PATTERN.test(this.repository().trim()));

  protected save(): void {
    this.attempted.set(true);
    if (!this.validRepo() || !this.credentialId()) return;
    this.saving.set(true);
    this.error.set(null);
    this.access
      .linkRepository(this.projectId(), {
        repository: this.repository().trim(),
        branch: this.branch().trim() || 'main',
        directory: this.directory().trim() || undefined,
        credentialId: this.credentialId(),
      })
      .subscribe({
        next: (repo) => {
          this.saving.set(false);
          this.link.set(repo);
          this.toast.success(`Linked ${repo.repository}`);
        },
        error: (err: unknown) => {
          this.saving.set(false);
          const e = ApiError.from(err);
          this.error.set(e.detail || e.title);
        },
      });
  }

  protected async unlink(): Promise<void> {
    const ok = await this.confirm.confirm({
      title: 'Unlink the repository?',
      message: 'Existing commits stay on GitHub. You can link it again at any time.',
      confirmLabel: 'Unlink',
      tone: 'danger',
    });
    if (!ok) return;
    this.access.unlinkRepository(this.projectId()).subscribe(() => {
      this.link.set(null);
      this.toast.success('Repository unlinked');
    });
  }
}
