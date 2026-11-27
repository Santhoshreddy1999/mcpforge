import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ApiError } from '../../core/api/api-error';
import { AccessApi } from '../../core/api/access.api';
import { OrganizationsApi } from '../../core/api/organizations.api';
import { SessionService } from '../../core/auth/session.service';
import { OrgContextService } from '../../core/context/org-context.service';
import type { Member, OrgRole } from '../../core/models/api';
import { ToastService } from '../../core/notify/toast.service';
import { formatDate, formatRelative } from '../../core/util/format';
import { ORG_ROLE_DESCRIPTIONS, roleLabel } from '../../core/util/roles';
import { ActivityFeedComponent } from '../../shared/ui/activity-feed';
import { BadgeComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CardComponent } from '../../shared/ui/card';
import { ConfirmService } from '../../shared/ui/dialog/confirm';
import { InputComponent } from '../../shared/ui/form/input';
import { SelectComponent, type SelectOption } from '../../shared/ui/form/select';
import { IconButtonComponent } from '../../shared/ui/icon-button';
import { AvatarComponent, SkeletonComponent } from '../../shared/ui/misc';
import { PaginationComponent } from '../../shared/ui/pagination';
import { EmptyStateComponent, ErrorStateComponent } from '../../shared/ui/states';

const ROLES: OrgRole[] = ['OWNER', 'ADMIN', 'DEVELOPER', 'VIEWER'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Component({
  selector: 'mf-organization-settings',
  imports: [
    ActivityFeedComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    InputComponent,
    SelectComponent,
    IconButtonComponent,
    AvatarComponent,
    SkeletonComponent,
    PaginationComponent,
    EmptyStateComponent,
    ErrorStateComponent,
  ],
  template: `
    @if (!orgId()) {
      <mf-card
        ><mf-empty-state
          icon="building"
          title="No organization"
          description="You aren’t a member of an organization yet. Ask an admin to add you by email."
      /></mf-card>
    } @else {
      <div class="space-y-4">
        <mf-card title="Organization" icon="building">
          @if (org.error()) {
            <mf-error-state [compact]="true" [error]="org.error()" (retry)="org.reload()" />
          } @else if (!org.hasValue()) {
            <mf-skeleton class="h-24 w-full" />
          } @else {
            @let o = org.value();
            <form class="space-y-4" (submit)="$event.preventDefault(); rename()">
              <div class="grid gap-4 sm:grid-cols-2">
                <mf-input
                  label="Name"
                  [(value)]="name"
                  [readonly]="!isAdmin()"
                  [required]="true"
                  [maxlength]="100"
                  [hint]="isAdmin() ? null : 'Only admins can rename the organization.'"
                />
                <mf-input label="Slug" [value]="o.slug" [readonly]="true" [mono]="true" />
              </div>
              <dl class="grid gap-3 text-[13px] sm:grid-cols-4">
                <div>
                  <dt class="text-xs text-fg-subtle">Plan</dt>
                  <dd>
                    <mf-badge tone="accent">{{ label(o.plan) }}</mf-badge>
                  </dd>
                </div>
                <div>
                  <dt class="text-xs text-fg-subtle">Members</dt>
                  <dd class="text-fg tabular-nums">{{ o.memberCount }}</dd>
                </div>
                <div>
                  <dt class="text-xs text-fg-subtle">Your role</dt>
                  <dd class="text-fg">{{ label(o.myRole) }}</dd>
                </div>
                <div>
                  <dt class="text-xs text-fg-subtle">Created</dt>
                  <dd class="text-fg">{{ date(o.createdAt) }}</dd>
                </div>
              </dl>
              @if (isAdmin()) {
                <div class="flex justify-end">
                  <button
                    mfButton
                    variant="primary"
                    type="submit"
                    [loading]="renaming()"
                    [disabled]="!name().trim() || name().trim() === o.name"
                  >
                    Save name
                  </button>
                </div>
              }
            </form>
          }
        </mf-card>

        <mf-card
          title="Members"
          icon="users"
          [padded]="false"
          description="Organization roles decide who can create projects and manage access. Project roles are set per project."
        >
          @if (isAdmin()) {
            <form
              class="flex flex-col gap-2 border-b border-line p-4 sm:flex-row sm:items-start"
              (submit)="$event.preventDefault(); add()"
            >
              <mf-input
                class="flex-1"
                ariaLabel="Email of the person to add"
                type="email"
                placeholder="teammate@company.com"
                icon="mail"
                [(value)]="email"
                [error]="addError()"
                autocomplete="off"
                data-testid="member-email"
              />
              <mf-select
                class="sm:w-40"
                ariaLabel="Role"
                [options]="roleOptions()"
                [(value)]="newRole"
              />
              <button
                mfButton
                variant="primary"
                icon="user-plus"
                type="submit"
                [loading]="adding()"
                [disabled]="!email().trim()"
              >
                Add member
              </button>
            </form>
            <p class="border-b border-line px-4 py-2 text-xs text-fg-subtle">
              People need an MCPForge account before they can be added. {{ roleHint() }}
            </p>
          }
          @if (members.error()) {
            <mf-error-state [compact]="true" [error]="members.error()" (retry)="members.reload()" />
          } @else if (!members.hasValue()) {
            <div class="space-y-2 p-4">
              @for (i of [1, 2, 3]; track i) {
                <mf-skeleton class="h-10 w-full" />
              }
            </div>
          } @else {
            <ul class="divide-y divide-line" data-testid="member-list">
              @for (m of members.value(); track m.userId + ':' + rev()) {
                <li class="flex flex-wrap items-center gap-3 px-4 py-3">
                  <mf-avatar [name]="m.displayName || m.email" />
                  <div class="min-w-0 flex-1">
                    <p class="truncate text-[13px] font-medium text-fg">
                      {{ m.displayName }}
                      @if (m.userId === me()) {
                        <span class="text-xs font-normal text-fg-subtle">(you)</span>
                      }
                    </p>
                    <p class="truncate text-xs text-fg-muted">
                      {{ m.email }} · joined {{ relative(m.joinedAt) }}
                    </p>
                  </div>
                  @if (isAdmin() && m.userId !== me()) {
                    <mf-select
                      class="w-36"
                      size="sm"
                      [ariaLabel]="'Role of ' + m.displayName"
                      [options]="roleOptions()"
                      [value]="m.role"
                      (valueChange)="changeRole(m, $event)"
                      [disabled]="busy().has(m.userId) || (m.role === 'OWNER' && !isOwner())"
                    />
                    <button
                      mfIconButton
                      icon="user-x"
                      [label]="'Remove ' + m.displayName"
                      variant="ghost"
                      size="sm"
                      type="button"
                      [loading]="busy().has(m.userId)"
                      [disabled]="m.role === 'OWNER' && !isOwner()"
                      (click)="remove(m)"
                    ></button>
                  } @else {
                    <mf-badge>{{ label(m.role) }}</mf-badge>
                  }
                </li>
              }
            </ul>
          }
        </mf-card>

        <mf-card
          title="Audit log"
          icon="scroll-text"
          [padded]="false"
          description="Sign-ins, approvals, deployments, key and permission changes."
        >
          @if (!isAdmin()) {
            <p class="px-5 py-4 text-[13px] text-fg-muted">
              The organization audit log is visible to admins and owners.
            </p>
          } @else if (audit.error()) {
            <mf-error-state [compact]="true" [error]="audit.error()" (retry)="audit.reload()" />
          } @else if (!audit.hasValue()) {
            <div class="p-4"><mf-skeleton class="h-40 w-full" /></div>
          } @else {
            <div class="flex items-center gap-2 border-b border-line px-4 py-2">
              <mf-input
                class="w-64"
                icon="search"
                ariaLabel="Filter by action"
                placeholder="Action, e.g. tool.approve"
                [mono]="true"
                [clearable]="true"
                [(value)]="action"
              />
            </div>
            @if (audit.value().items.length) {
              <div class="px-4 py-2"><mf-activity-feed [events]="audit.value().items" /></div>
              <mf-pagination
                class="border-t border-line px-4 py-2"
                [(page)]="auditPage"
                [size]="audit.value().size"
                [totalItems]="audit.value().totalItems"
                [totalPages]="audit.value().totalPages"
              />
            } @else {
              <mf-empty-state [compact]="true" icon="scroll-text" title="No matching events" />
            }
          }
        </mf-card>
      </div>
    }
  `,
})
export class OrganizationSettingsPage {
  private readonly api = inject(OrganizationsApi);
  private readonly access = inject(AccessApi);
  private readonly context = inject(OrgContextService);
  private readonly session = inject(SessionService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  protected readonly orgId = this.context.currentId;
  protected readonly me = computed(() => this.session.user()?.id ?? null);
  protected readonly isAdmin = this.context.isOrgAdmin;
  protected readonly isOwner = computed(() => this.context.current()?.role === 'OWNER');

  protected readonly org = rxResource({
    params: () => this.orgId() ?? undefined,
    stream: ({ params }) => this.api.get(params),
  });
  protected readonly members = rxResource({
    params: () => this.orgId() ?? undefined,
    stream: ({ params }) => this.api.members(params),
  });
  protected readonly action = signal('');
  protected readonly auditPage = linkedSignal<string, number>({
    source: () => `${this.orgId()}|${this.action()}`,
    computation: () => 0,
  });
  protected readonly audit = rxResource({
    params: () =>
      this.orgId() && this.isAdmin()
        ? {
            organizationId: this.orgId()!,
            action: this.action().trim() || undefined,
            page: this.auditPage(),
          }
        : undefined,
    stream: ({ params }) => this.access.auditLogs({ ...params, size: 15 }),
  });

  protected readonly name = linkedSignal(() => (this.org.hasValue() ? this.org.value().name : ''));
  protected readonly renaming = signal(false);
  protected readonly email = signal('');
  protected readonly newRole = signal<OrgRole | ''>('DEVELOPER');
  protected readonly adding = signal(false);
  protected readonly addServerError = signal<string | null>(null);
  protected readonly addError = computed(() => {
    const value = this.email().trim();
    if (value && !EMAIL.test(value)) return 'Enter an email address.';
    return this.addServerError();
  });
  protected readonly busy = signal<ReadonlySet<string>>(new Set());
  /** Bumped to re-render rows whose native role select must snap back after a cancelled change. */
  protected readonly rev = signal(0);

  protected readonly roleOptions = computed<SelectOption<OrgRole>[]>(() =>
    ROLES.map((r) => ({
      value: r,
      label: roleLabel(r),
      disabled: r === 'OWNER' && !this.isOwner(),
    })),
  );
  protected readonly roleHint = computed(() => {
    const role = this.newRole();
    return role ? `${roleLabel(role)}: ${ORG_ROLE_DESCRIPTIONS[role]}` : '';
  });

  protected readonly label = roleLabel;
  protected readonly date = (iso: string) => formatDate(iso);
  protected readonly relative = (iso: string) => formatRelative(iso);

  protected rename(): void {
    const id = this.orgId();
    const name = this.name().trim();
    if (!id || !name) return;
    this.renaming.set(true);
    this.api.update(id, name).subscribe({
      next: (org) => {
        this.renaming.set(false);
        this.org.set(org);
        this.session.setMemberships(
          this.session
            .memberships()
            .map((m) => (m.organizationId === org.id ? { ...m, organizationName: org.name } : m)),
        );
        this.toast.success('Organization renamed', org.name);
      },
      error: () => this.renaming.set(false),
    });
  }

  protected add(): void {
    const id = this.orgId();
    const email = this.email().trim();
    const role = this.newRole();
    if (!id || !email || !role || this.addError()) return;
    this.adding.set(true);
    this.addServerError.set(null);
    this.api.addMember(id, email, role).subscribe({
      next: (member) => {
        this.adding.set(false);
        this.email.set('');
        this.members.update((list) =>
          list ? [...list.filter((m) => m.userId !== member.userId), member] : [member],
        );
        this.toast.success(
          `${member.displayName} added`,
          `${roleLabel(member.role)} in this organization`,
        );
      },
      error: (err: unknown) => {
        this.adding.set(false);
        const e = ApiError.from(err);
        this.addServerError.set(
          e.status === 404
            ? 'No MCPForge account uses this email yet.'
            : (e.fieldError('email') ?? e.detail ?? e.title),
        );
      },
    });
  }

  protected async changeRole(member: Member, role: OrgRole | ''): Promise<void> {
    const id = this.orgId();
    if (!id || !role || role === member.role) return;
    if (
      role === 'OWNER' &&
      !(await this.confirm.confirm({
        title: `Make ${member.displayName} an owner?`,
        message: 'Owners have full control, including removing other owners.',
        confirmLabel: 'Make owner',
      }))
    ) {
      this.rev.update((n) => n + 1);
      return;
    }
    this.setBusy(member.userId, true);
    this.api.updateMember(id, member.userId, role).subscribe({
      next: (updated) => {
        this.setBusy(member.userId, false);
        this.members.update((list) =>
          list?.map((m) => (m.userId === updated.userId ? updated : m)),
        );
        this.toast.success(
          'Role updated',
          `${updated.displayName} is now ${roleLabel(updated.role)}`,
        );
      },
      error: () => {
        this.setBusy(member.userId, false);
        this.rev.update((n) => n + 1);
      },
    });
  }

  protected async remove(member: Member): Promise<void> {
    const id = this.orgId();
    if (!id) return;
    const ok = await this.confirm.confirm({
      title: `Remove ${member.displayName}?`,
      message:
        'They lose access to every project of this organization. Their past actions stay in the audit log.',
      confirmLabel: 'Remove member',
      tone: 'danger',
    });
    if (!ok) return;
    this.setBusy(member.userId, true);
    this.api.removeMember(id, member.userId).subscribe({
      next: () => {
        this.setBusy(member.userId, false);
        this.members.update((list) => list?.filter((m) => m.userId !== member.userId));
        this.toast.success('Member removed', member.email);
      },
      error: () => this.setBusy(member.userId, false),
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
