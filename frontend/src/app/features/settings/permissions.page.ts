import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ApiError } from '../../core/api/api-error';
import { AccessApi } from '../../core/api/access.api';
import { OrganizationsApi } from '../../core/api/organizations.api';
import { SessionService } from '../../core/auth/session.service';
import { ProjectContextService } from '../../core/context/project-context.service';
import type { ProjectPermission, ProjectRole } from '../../core/models/api';
import { ToastService } from '../../core/notify/toast.service';
import { formatRelative } from '../../core/util/format';
import { PROJECT_ROLE_DESCRIPTIONS, projectCapabilities, roleLabel } from '../../core/util/roles';
import { BadgeComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CardComponent } from '../../shared/ui/card';
import { ConfirmService } from '../../shared/ui/dialog/confirm';
import { SelectComponent, type SelectOption } from '../../shared/ui/form/select';
import { IconComponent } from '../../shared/ui/icon/icon';
import { IconButtonComponent } from '../../shared/ui/icon-button';
import { AvatarComponent, SkeletonComponent } from '../../shared/ui/misc';
import { ErrorStateComponent } from '../../shared/ui/states';
import { ProjectRequiredComponent } from '../projects/project-required';

const ROLES: ProjectRole[] = ['ADMIN', 'EDITOR', 'OPERATOR', 'VIEWER'];

const MATRIX: { capability: string; min: ProjectRole }[] = [
  { capability: 'Read the project, versions, logs and monitoring', min: 'VIEWER' },
  { capability: 'Start and stop sandbox servers, use the Playground', min: 'OPERATOR' },
  { capability: 'Deploy approved versions', min: 'OPERATOR' },
  {
    capability: 'Edit tools, integrations and settings; generate versions; write secrets',
    min: 'EDITOR',
  },
  { capability: 'Approve tools and versions, manage access and API keys, delete', min: 'ADMIN' },
];
const RANK: Record<ProjectRole, number> = { VIEWER: 0, OPERATOR: 1, EDITOR: 2, ADMIN: 3 };

/** `/settings/permissions?project=` */
@Component({
  selector: 'mf-permissions-settings',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    SelectComponent,
    IconComponent,
    IconButtonComponent,
    AvatarComponent,
    SkeletonComponent,
    ErrorStateComponent,
    ProjectRequiredComponent,
  ],
  template: `
    @if (!projectId()) {
      <mf-project-required
        description="Access is granted per project. Pick the project to manage."
      />
    } @else {
      <div class="space-y-4">
        <mf-card
          [title]="'Access to ' + (projectName() ?? 'this project')"
          icon="users"
          [padded]="false"
          description="Organization members only see projects they’ve been given a role on; organization owners and admins manage every project."
        >
          @if (isAdmin()) {
            <form
              class="flex flex-col gap-2 border-b border-line p-4 sm:flex-row"
              (submit)="$event.preventDefault(); grant()"
            >
              <mf-select
                class="flex-1"
                ariaLabel="Organization member"
                [options]="candidateOptions()"
                [(value)]="userId"
                placeholder="Choose a member"
                data-testid="grant-user"
              />
              <mf-select
                class="sm:w-40"
                ariaLabel="Role"
                [options]="roleOptions"
                [(value)]="role"
              />
              <button
                mfButton
                variant="primary"
                icon="user-plus"
                type="submit"
                [loading]="granting()"
                [disabled]="!userId()"
              >
                Grant access
              </button>
            </form>
            @if (role(); as r) {
              <p class="border-b border-line px-4 py-2 text-xs text-fg-subtle">
                {{ label(r) }}: {{ descriptions[r] }}
              </p>
            }
          }
          @if (permissions.error()) {
            <mf-error-state
              [compact]="true"
              [error]="permissions.error()"
              (retry)="permissions.reload()"
            />
          } @else if (!permissions.hasValue()) {
            <div class="space-y-2 p-4">
              @for (i of [1, 2, 3]; track i) {
                <mf-skeleton class="h-10 w-full" />
              }
            </div>
          } @else {
            <ul class="divide-y divide-line" data-testid="permission-list">
              @for (p of permissions.value(); track p.userId + ':' + rev()) {
                <li class="flex flex-wrap items-center gap-3 px-4 py-3">
                  <mf-avatar [name]="p.displayName || p.email" />
                  <div class="min-w-0 flex-1">
                    <p class="truncate text-[13px] font-medium text-fg">
                      {{ p.displayName }}
                      @if (p.userId === me()) {
                        <span class="text-xs font-normal text-fg-subtle">(you)</span>
                      }
                    </p>
                    <p class="truncate text-xs text-fg-muted">
                      {{ p.email
                      }}{{ p.grantedBy ? ' · granted by ' + p.grantedBy.displayName : '' }} ·
                      {{ relative(p.createdAt) }}
                    </p>
                  </div>
                  @if (isAdmin() && p.userId !== me()) {
                    <mf-select
                      class="w-36"
                      size="sm"
                      [ariaLabel]="'Role of ' + p.displayName"
                      [options]="roleOptions"
                      [value]="p.role"
                      (valueChange)="update(p, $event)"
                      [disabled]="busy().has(p.userId)"
                    />
                    <button
                      mfIconButton
                      icon="user-x"
                      [label]="'Revoke access for ' + p.displayName"
                      size="sm"
                      type="button"
                      [loading]="busy().has(p.userId)"
                      (click)="revoke(p)"
                    ></button>
                  } @else {
                    <mf-badge>{{ label(p.role) }}</mf-badge>
                  }
                </li>
              } @empty {
                <li class="px-4 py-6 text-center text-[13px] text-fg-subtle">
                  Nobody has an explicit role on this project yet.
                </li>
              }
            </ul>
          }
        </mf-card>

        <mf-card title="What each role can do" icon="shield-check" [padded]="false">
          <div class="overflow-x-auto">
            <table class="w-full text-left text-[13px]">
              <thead>
                <tr class="border-b border-line text-xs text-fg-subtle">
                  <th class="px-4 py-2 font-medium">Capability</th>
                  @for (r of matrixRoles; track r) {
                    <th class="w-24 px-2 py-2 text-center font-medium">{{ label(r) }}</th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (row of matrix; track row.capability) {
                  <tr class="border-b border-line last:border-0">
                    <td class="px-4 py-2 text-fg-muted">{{ row.capability }}</td>
                    @for (r of matrixRoles; track r) {
                      <td class="px-2 py-2 text-center">
                        @if (allows(r, row.min)) {
                          <mf-icon name="check" class="inline size-4 text-success" />
                          <span class="sr-only">Yes</span>
                        } @else {
                          <span class="text-fg-subtle" aria-label="No">—</span>
                        }
                      </td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <p class="border-t border-line px-4 py-2 text-xs text-fg-subtle">
            Approvals always need a signed-in admin; API keys can never approve.
          </p>
        </mf-card>
      </div>
    }
  `,
})
export class PermissionsSettingsPage {
  private readonly api = inject(AccessApi);
  private readonly orgs = inject(OrganizationsApi);
  private readonly context = inject(ProjectContextService);
  private readonly session = inject(SessionService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  readonly project = input<string | undefined>();

  protected readonly projectId = computed(() => this.project() ?? this.context.projectId());
  private readonly current = computed(() => {
    const p = this.context.current();
    return p && p.id === this.projectId() ? p : null;
  });
  protected readonly projectName = computed(() => this.current()?.name ?? null);
  protected readonly isAdmin = computed(() => projectCapabilities(this.current()?.myRole).isAdmin);
  protected readonly me = computed(() => this.session.user()?.id ?? null);

  protected readonly permissions = rxResource({
    params: () => this.projectId() ?? undefined,
    stream: ({ params }) => this.api.permissions(params),
  });
  private readonly members = rxResource({
    params: () => (this.isAdmin() ? this.current()?.organizationId : undefined),
    stream: ({ params }) => this.orgs.members(params),
  });
  protected readonly candidateOptions = computed<SelectOption<string>[]>(() => {
    const granted = new Set(
      (this.permissions.hasValue() ? this.permissions.value() : []).map((p) => p.userId),
    );
    const members = this.members.hasValue() ? this.members.value() : [];
    return members
      .filter((m) => !granted.has(m.userId))
      .map((m) => ({ value: m.userId, label: `${m.displayName} — ${m.email}` }));
  });

  protected readonly roleOptions: SelectOption<ProjectRole>[] = ROLES.map((r) => ({
    value: r,
    label: roleLabel(r),
  }));
  protected readonly matrix = MATRIX;
  protected readonly matrixRoles: ProjectRole[] = ['VIEWER', 'OPERATOR', 'EDITOR', 'ADMIN'];
  protected readonly userId = linkedSignal<SelectOption<string>[], string>({
    source: this.candidateOptions,
    computation: (options, previous) =>
      previous && options.some((o) => o.value === previous.value) ? previous.value : '',
  });
  protected readonly role = signal<ProjectRole | ''>('EDITOR');
  protected readonly granting = signal(false);
  protected readonly busy = signal<ReadonlySet<string>>(new Set());
  protected readonly rev = signal(0);

  protected readonly label = roleLabel;
  protected readonly descriptions = PROJECT_ROLE_DESCRIPTIONS;
  protected readonly relative = (iso: string) => formatRelative(iso);

  protected allows(role: ProjectRole, min: ProjectRole): boolean {
    return RANK[role] >= RANK[min];
  }

  protected grant(): void {
    const projectId = this.projectId();
    const userId = this.userId();
    const role = this.role();
    if (!projectId || !userId || !role) return;
    this.granting.set(true);
    this.api.grantPermission(projectId, userId, role).subscribe({
      next: (permission) => {
        this.granting.set(false);
        this.permissions.update((list) => [
          ...(list ?? []).filter((p) => p.userId !== permission.userId),
          permission,
        ]);
        this.toast.success(
          'Access granted',
          `${permission.displayName} is ${roleLabel(permission.role)}`,
        );
      },
      error: (err: unknown) => {
        this.granting.set(false);
        const e = ApiError.from(err);
        if (!e.notified) this.toast.error(e.title, e.detail);
      },
    });
  }

  protected update(permission: ProjectPermission, role: ProjectRole | ''): void {
    const projectId = this.projectId();
    if (!projectId || !role || role === permission.role) return;
    this.setBusy(permission.userId, true);
    this.api.grantPermission(projectId, permission.userId, role).subscribe({
      next: (updated) => {
        this.setBusy(permission.userId, false);
        this.permissions.update((list) =>
          list?.map((p) => (p.userId === updated.userId ? updated : p)),
        );
        this.toast.success(
          'Role updated',
          `${updated.displayName} is now ${roleLabel(updated.role)}`,
        );
      },
      error: (err: unknown) => {
        this.setBusy(permission.userId, false);
        this.rev.update((n) => n + 1);
        const e = ApiError.from(err);
        if (!e.notified) this.toast.error(e.title, e.detail);
      },
    });
  }

  protected async revoke(permission: ProjectPermission): Promise<void> {
    const projectId = this.projectId();
    if (!projectId) return;
    const ok = await this.confirm.confirm({
      title: `Revoke ${permission.displayName}’s access?`,
      message: `They can no longer open ${this.projectName() ?? 'this project'} unless an organization role grants it.`,
      confirmLabel: 'Revoke access',
      tone: 'danger',
    });
    if (!ok) return;
    this.setBusy(permission.userId, true);
    this.api.revokePermission(projectId, permission.userId).subscribe({
      next: () => {
        this.setBusy(permission.userId, false);
        this.permissions.update((list) => list?.filter((p) => p.userId !== permission.userId));
        this.toast.success('Access revoked', permission.email);
      },
      error: () => this.setBusy(permission.userId, false),
    });
  }

  private setBusy(userId: string, busy: boolean): void {
    this.busy.update((set) => {
      const next = new Set(set);
      if (busy) next.add(userId);
      else next.delete(userId);
      return next;
    });
  }
}
