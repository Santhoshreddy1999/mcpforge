import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ApiError } from '../../core/api/api-error';
import { CredentialsApi } from '../../core/api/credentials.api';
import { DeploymentsApi } from '../../core/api/deployments.api';
import { ProjectsApi } from '../../core/api/projects.api';
import { VersionsApi } from '../../core/api/versions.api';
import { OrgContextService } from '../../core/context/org-context.service';
import type {
  CreateDeployment,
  Deployment,
  DeploymentTarget,
  ServerVersion,
} from '../../core/models/api';
import { ToastService } from '../../core/notify/toast.service';
import { DEFAULT_ENVIRONMENT, environmentNames } from '../../core/util/environments';
import { formatDate } from '../../core/util/format';
import { ButtonComponent } from '../../shared/ui/button';
import { CalloutComponent } from '../../shared/ui/card';
import { DialogLayoutComponent } from '../../shared/ui/dialog/dialog-layout';
import { InputComponent } from '../../shared/ui/form/input';
import { RadioGroupComponent, type RadioOption } from '../../shared/ui/form/radio-group';
import { SelectComponent, type SelectOption } from '../../shared/ui/form/select';
import { SkeletonComponent } from '../../shared/ui/misc';
import { DEPLOYMENT_TARGETS, TARGET_ORDER } from './deployment-model';

export interface CreateDeploymentData {
  projectId: string | null;
  versionId?: string;
  /** Hide the project picker, e.g. when opened from a project page. */
  lockProject?: boolean;
}

const NAMESPACE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
const IMAGE_REPOSITORY =
  /^[a-z0-9]+(?:[._-][a-z0-9]+)*(?::[0-9]{1,5})?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$/;

/** Deploys an approved version. Closes with the created deployment. */
@Component({
  selector: 'mf-create-deployment',
  imports: [
    RouterLink,
    ButtonComponent,
    CalloutComponent,
    DialogLayoutComponent,
    InputComponent,
    RadioGroupComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <mf-dialog
      title="New deployment"
      description="Ship a generated server version. Managed Docker runs it for you; the other targets produce a bundle you apply yourself."
    >
      <div class="space-y-5">
        @if (!data.lockProject) {
          <mf-select
            label="Project"
            [options]="projectOptions()"
            [(value)]="projectId"
            placeholder="Choose a project"
            [required]="true"
            data-testid="deploy-project"
          />
        }

        @if (projectId()) {
          @if (versions.error()) {
            <mf-callout tone="danger" title="Versions couldn’t be loaded">
              {{ versionsError() }}
              <button
                mfButton
                size="xs"
                variant="ghost"
                type="button"
                class="ml-1"
                (click)="versions.reload()"
              >
                Retry
              </button>
            </mf-callout>
          } @else if (!versions.hasValue()) {
            <mf-skeleton class="h-16 w-full" />
          } @else if (!approved().length) {
            <mf-callout
              tone="warning"
              title="No approved version yet"
              data-testid="no-approved-versions"
            >
              Deployments only accept versions an admin has approved after reviewing the generated
              code and lint report.
              @if (unapprovedCount()) {
                This project has {{ unapprovedCount() }} version{{
                  unapprovedCount() === 1 ? '' : 's'
                }}
                waiting for review.
              }
              <div class="mt-2">
                <a
                  mfButton
                  size="sm"
                  icon="git-branch"
                  [routerLink]="['/projects', projectId(), 'builder', 'versions']"
                  (click)="ref.close()"
                  >Review versions</a
                >
              </div>
            </mf-callout>
          } @else {
            <div>
              <mf-select
                label="Version"
                [options]="versionOptions()"
                [(value)]="versionId"
                [required]="true"
                data-testid="deploy-version"
              />
              <p class="mf-hint">
                Only approved versions are listed{{
                  unapprovedCount()
                    ? ' — ' +
                      unapprovedCount() +
                      ' pending or rejected version' +
                      (unapprovedCount() === 1 ? ' is' : 's are') +
                      ' hidden'
                    : ''
                }}. Approval pins exactly which code runs in production; run unapproved versions in
                the sandbox instead.
              </p>
            </div>
          }
        }

        <mf-radio-group
          label="Target"
          variant="cards"
          [columns]="2"
          [options]="targetOptions"
          [(value)]="target"
        />

        <div class="grid gap-4 sm:grid-cols-2">
          <mf-select
            label="Environment"
            [options]="environmentOptions()"
            [(value)]="environment"
            hint="Secrets and variables of this environment are used."
            [required]="true"
            data-testid="deploy-environment"
          />
          @if (target() !== 'local') {
            <mf-input
              label="Image repository"
              [optional]="true"
              [mono]="true"
              placeholder="ghcr.io/acme/bike-manager"
              [(value)]="imageRepository"
              [error]="imageRepositoryError()"
              hint="Leave empty to tag a local image."
            />
          }
        </div>

        @if (target() === 'kubernetes') {
          <div class="grid gap-4 sm:grid-cols-2">
            <mf-input
              label="Replicas"
              type="number"
              [min]="1"
              [max]="100"
              [(value)]="replicas"
              [error]="replicasError()"
            />
            <mf-input
              label="Namespace"
              [optional]="true"
              [mono]="true"
              placeholder="mcp"
              [(value)]="namespace"
              [error]="namespaceError()"
              hint="Defaults to the manifest’s namespace."
            />
          </div>
        }

        @if (missing(); as m) {
          <mf-callout
            tone="danger"
            title="Secrets missing for {{ environment() }}"
            data-testid="deploy-missing-credentials"
          >
            The server can’t start without {{ m.join(', ') }}.
            <a
              class="mf-link ml-1"
              [routerLink]="['/projects', projectId(), 'builder', 'environment']"
              (click)="ref.close()"
              >Add secrets</a
            >
          </mf-callout>
        } @else if (error(); as e) {
          <mf-callout tone="danger" [title]="e.title">{{ e.detail }}</mf-callout>
        }
      </div>
      <ng-container dialogFooter>
        <button mfButton variant="ghost" type="button" (click)="ref.close()">Cancel</button>
        <button
          mfButton
          variant="primary"
          icon="rocket"
          type="button"
          [loading]="busy()"
          [disabled]="!canSubmit()"
          (click)="submit()"
          data-testid="confirm-deploy"
        >
          {{ targetInfo().managed ? 'Deploy' : 'Build bundle' }}
        </button>
      </ng-container>
    </mf-dialog>
  `,
})
export class CreateDeploymentComponent {
  protected readonly data = inject<CreateDeploymentData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<Deployment>>(DialogRef);
  private readonly api = inject(DeploymentsApi);
  private readonly versionsApi = inject(VersionsApi);
  private readonly projectsApi = inject(ProjectsApi);
  private readonly credentialsApi = inject(CredentialsApi);
  private readonly org = inject(OrgContextService);
  private readonly toast = inject(ToastService);

  protected readonly projectId = signal<string>(this.data.projectId ?? '');
  protected readonly projects = rxResource({
    params: () =>
      this.data.lockProject ? undefined : { organizationId: this.org.currentId() ?? undefined },
    stream: ({ params }) =>
      this.projectsApi.list({
        organizationId: params.organizationId,
        size: 100,
        sort: 'name,asc',
        status: 'ACTIVE',
      }),
  });
  protected readonly projectOptions = computed<SelectOption<string>[]>(() =>
    this.projects.hasValue()
      ? this.projects.value().items.map((p) => ({ value: p.id, label: p.name }))
      : [],
  );

  protected readonly versions = rxResource({
    params: () => this.projectId() || undefined,
    stream: ({ params }) => this.versionsApi.list(params),
  });
  protected readonly versionsError = computed(() => {
    const e = this.versions.error();
    return e ? (ApiError.from(e).detail ?? ApiError.from(e).title) : '';
  });
  protected readonly approved = computed<ServerVersion[]>(() =>
    this.versions.hasValue()
      ? this.versions
          .value()
          .filter((v) => v.status === 'APPROVED')
          .sort((a, b) => b.versionNumber - a.versionNumber)
      : [],
  );
  protected readonly unapprovedCount = computed(() =>
    this.versions.hasValue() ? this.versions.value().length - this.approved().length : 0,
  );
  protected readonly versionOptions = computed<SelectOption<string>[]>(() =>
    this.approved().map((v) => ({
      value: v.id,
      label: `v${v.semver} · #${v.versionNumber} · ${v.toolCount} tools${v.approvedAt ? ' · approved ' + formatDate(v.approvedAt) : ''}`,
    })),
  );
  protected readonly versionId = linkedSignal<ServerVersion[], string>({
    source: this.approved,
    computation: (approved, previous) => {
      if (previous && approved.some((v) => v.id === previous.value)) return previous.value;
      return approved.find((v) => v.id === this.data.versionId)?.id ?? approved[0]?.id ?? '';
    },
  });

  protected readonly targetOptions: RadioOption<DeploymentTarget>[] = TARGET_ORDER.map((t) => ({
    value: t,
    label: DEPLOYMENT_TARGETS[t].label,
    description: DEPLOYMENT_TARGETS[t].description,
    icon: DEPLOYMENT_TARGETS[t].icon,
    badge: DEPLOYMENT_TARGETS[t].managed ? 'Managed' : undefined,
  }));
  protected readonly target = signal<DeploymentTarget | null>('docker');
  protected readonly targetInfo = computed(() => DEPLOYMENT_TARGETS[this.target() ?? 'docker']);

  private readonly environments = rxResource({
    params: () => this.projectId() || undefined,
    stream: ({ params }) => this.credentialsApi.environments(params),
  });
  protected readonly environmentOptions = computed<SelectOption<string>[]>(() => {
    const names = environmentNames(this.environments.hasValue() ? this.environments.value() : []);
    if (!names.includes('production')) names.push('production');
    return names.map((n) => ({ value: n, label: n }));
  });
  protected readonly environment = linkedSignal<SelectOption<string>[], string>({
    source: this.environmentOptions,
    computation: (options, previous) => {
      if (previous && options.some((o) => o.value === previous.value)) return previous.value;
      return options.some((o) => o.value === 'production') ? 'production' : DEFAULT_ENVIRONMENT;
    },
  });

  protected readonly imageRepository = signal('');
  protected readonly replicas = signal('2');
  protected readonly namespace = signal('');

  protected readonly imageRepositoryError = computed(() => {
    const value = this.imageRepository().trim();
    if (!value) return this.serverError('imageRepository');
    return IMAGE_REPOSITORY.test(value)
      ? this.serverError('imageRepository')
      : 'Use a lowercase registry path without a tag, e.g. ghcr.io/acme/server.';
  });
  protected readonly replicasError = computed(() => {
    const n = Number(this.replicas());
    return Number.isInteger(n) && n >= 1 && n <= 100
      ? this.serverError('replicas')
      : 'Between 1 and 100.';
  });
  protected readonly namespaceError = computed(() => {
    const value = this.namespace().trim();
    return !value || NAMESPACE.test(value)
      ? this.serverError('namespace')
      : 'Lowercase letters, digits and dashes (max 63).';
  });

  protected readonly busy = signal(false);
  protected readonly error = signal<ApiError | null>(null);
  protected readonly missing = signal<string[] | null>(null);

  protected readonly canSubmit = computed(() => {
    if (
      this.busy() ||
      !this.projectId() ||
      !this.versionId() ||
      !this.target() ||
      !this.environment()
    )
      return false;
    const target = this.target();
    if (
      target !== 'local' &&
      this.imageRepository().trim() &&
      !IMAGE_REPOSITORY.test(this.imageRepository().trim())
    )
      return false;
    if (target === 'kubernetes') {
      const n = Number(this.replicas());
      if (!Number.isInteger(n) || n < 1 || n > 100) return false;
      if (this.namespace().trim() && !NAMESPACE.test(this.namespace().trim())) return false;
    }
    return true;
  });

  protected submit(): void {
    const target = this.target();
    if (!this.canSubmit() || !target) return;
    const body: CreateDeployment = {
      versionId: this.versionId(),
      target,
      environment: this.environment(),
    };
    if (target !== 'local' && this.imageRepository().trim())
      body.imageRepository = this.imageRepository().trim();
    if (target === 'kubernetes') {
      body.replicas = Number(this.replicas());
      if (this.namespace().trim()) body.namespace = this.namespace().trim();
    }
    this.busy.set(true);
    this.error.set(null);
    this.missing.set(null);
    this.api.create(this.projectId(), body).subscribe({
      next: (deployment) => {
        this.busy.set(false);
        this.toast.success(
          DEPLOYMENT_TARGETS[target].managed ? 'Deployment started' : 'Building the bundle',
          `v${deployment.version.semver} → ${DEPLOYMENT_TARGETS[target].label} (${deployment.environment})`,
        );
        this.ref.close(deployment);
      },
      error: (err: unknown) => {
        this.busy.set(false);
        const e = ApiError.from(err);
        if (e.code === 'missing_credentials') {
          const names = e.problem.missing?.length
            ? e.problem.missing
            : e.fieldErrors.map((f) => f.field);
          this.missing.set(names);
        } else {
          this.error.set(e);
        }
      },
    });
  }

  private serverError(field: string): string | null {
    return this.error()?.fieldError(field) ?? null;
  }
}
