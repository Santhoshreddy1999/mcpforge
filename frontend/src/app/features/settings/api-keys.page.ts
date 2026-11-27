import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { AccessApi, type KeyScope } from '../../core/api/access.api';
import { OrgContextService } from '../../core/context/org-context.service';
import { ProjectContextService } from '../../core/context/project-context.service';
import type { ApiKey, ApiKeyCreated } from '../../core/models/api';
import { ToastService } from '../../core/notify/toast.service';
import { formatDate, formatRelative } from '../../core/util/format';
import { projectCapabilities } from '../../core/util/roles';
import { BadgeComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CardComponent } from '../../shared/ui/card';
import { ConfirmService } from '../../shared/ui/dialog/confirm';
import { DialogService } from '../../shared/ui/dialog/dialog.service';
import { IconButtonComponent } from '../../shared/ui/icon-button';
import { SkeletonComponent } from '../../shared/ui/misc';
import { EmptyStateComponent, ErrorStateComponent } from '../../shared/ui/states';
import { SegmentedComponent, type SegmentOption } from '../../shared/ui/tabs';
import { ProjectRequiredComponent } from '../projects/project-required';
import {
  ApiKeyCreatedDialogComponent,
  CreateApiKeyDialogComponent,
  type CreateKeyData,
} from './api-key-dialogs';

type ScopeKind = 'project' | 'organization';

export function keyState(
  key: ApiKey,
  now = Date.now(),
): { label: string; tone: 'success' | 'danger' | 'neutral' | 'warning' } {
  if (key.revokedAt) return { label: 'Revoked', tone: 'danger' };
  if (key.expiresAt && Date.parse(key.expiresAt) <= now)
    return { label: 'Expired', tone: 'neutral' };
  if (key.expiresAt && Date.parse(key.expiresAt) - now < 7 * 86_400_000)
    return { label: 'Expires soon', tone: 'warning' };
  return { label: 'Active', tone: 'success' };
}

/** `/settings/api-keys?project=&scope=organization` */
@Component({
  selector: 'mf-api-keys-settings',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    IconButtonComponent,
    SkeletonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    SegmentedComponent,
    ProjectRequiredComponent,
  ],
  template: `
    <div class="mb-4 flex flex-wrap items-center gap-3">
      <mf-segmented [options]="kinds" [(value)]="kind" label="Key owner" />
      <span class="text-xs text-fg-subtle">{{
        kind() === 'project'
          ? 'Keys bound to one project can only access that project.'
          : 'Organization keys work across all its projects.'
      }}</span>
    </div>

    @if (!scope()) {
      @if (kind() === 'project') {
        <mf-project-required
          description="Project API keys belong to one project. Pick the project."
        />
      } @else {
        <mf-card
          ><mf-empty-state
            icon="building"
            title="No organization"
            description="Join or create an organization to manage organization keys."
        /></mf-card>
      }
    } @else {
      <mf-card
        [title]="title()"
        icon="key-round"
        [padded]="false"
        description="Use keys for CI, scripts and telemetry from self-hosted servers. The secret is shown once when the key is created."
      >
        <button
          cardActions
          mfButton
          size="sm"
          variant="primary"
          icon="plus"
          type="button"
          [disabled]="!canManage()"
          (click)="create()"
          data-testid="create-api-key"
        >
          New key
        </button>
        @if (!canManage()) {
          <p class="border-b border-line px-5 py-2 text-xs text-fg-subtle">
            {{ kind() === 'project' ? 'Project admins' : 'Organization admins' }} manage these keys.
          </p>
        }
        @if (keys.error()) {
          <mf-error-state [compact]="true" [error]="keys.error()" (retry)="keys.reload()" />
        } @else if (!keys.hasValue()) {
          <div class="space-y-2 p-4">
            @for (i of [1, 2, 3]; track i) {
              <mf-skeleton class="h-12 w-full" />
            }
          </div>
        } @else if (!keys.value().length) {
          <mf-empty-state
            [compact]="true"
            icon="key-round"
            title="No API keys yet"
            description="Create one for automation, e.g. a CI job that generates and deploys approved versions."
          >
            <button
              mfButton
              size="sm"
              variant="primary"
              icon="plus"
              type="button"
              [disabled]="!canManage()"
              (click)="create()"
            >
              Create a key
            </button>
          </mf-empty-state>
        } @else {
          <ul class="divide-y divide-line" data-testid="api-key-list">
            @for (k of keys.value(); track k.id) {
              @let state = stateOf(k);
              <li
                class="flex flex-wrap items-center gap-3 px-4 py-3"
                [class.opacity-60]="state.label === 'Revoked' || state.label === 'Expired'"
              >
                <div class="min-w-0 flex-1">
                  <p class="flex flex-wrap items-center gap-2 text-[13px] font-medium text-fg">
                    {{ k.name }}
                    <mf-badge [tone]="state.tone" [dot]="true">{{ state.label }}</mf-badge>
                    @if (k.systemManaged) {
                      <mf-badge tone="info">Managed by MCPForge</mf-badge>
                    }
                  </p>
                  <p
                    class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-muted"
                  >
                    <code class="font-mono text-fg-subtle">{{ k.prefix }}…</code>
                    @for (s of k.scopes; track s) {
                      <mf-badge [mono]="true">{{ s }}</mf-badge>
                    }
                  </p>
                  <p class="mt-1 text-2xs text-fg-subtle">
                    Created {{ date(k.createdAt)
                    }}{{ k.createdBy ? ' by ' + k.createdBy.displayName : '' }} ·
                    {{ k.lastUsedAt ? 'last used ' + relative(k.lastUsedAt) : 'never used'
                    }}{{ k.expiresAt ? ' · expires ' + date(k.expiresAt) : '' }}
                  </p>
                </div>
                @if (!k.revokedAt && !k.systemManaged && canManage()) {
                  <button
                    mfIconButton
                    icon="trash"
                    [label]="'Revoke ' + k.name"
                    variant="ghost"
                    size="sm"
                    type="button"
                    [loading]="busy().has(k.id)"
                    (click)="revoke(k)"
                  ></button>
                }
              </li>
            }
          </ul>
        }
      </mf-card>
    }
  `,
})
export class ApiKeysSettingsPage {
  private readonly api = inject(AccessApi);
  private readonly org = inject(OrgContextService);
  private readonly projects = inject(ProjectContextService);
  private readonly dialogs = inject(DialogService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly project = input<string | undefined>();
  readonly scopeParam = input<string | undefined>(undefined, { alias: 'scope' });

  protected readonly kinds: SegmentOption<ScopeKind>[] = [
    { value: 'project', label: 'Project keys', icon: 'folder-kanban' },
    { value: 'organization', label: 'Organization keys', icon: 'building' },
  ];
  protected readonly kind = linkedSignal<ScopeKind>(() =>
    this.scopeParam() === 'organization' ? 'organization' : 'project',
  );
  private readonly projectId = computed(() => this.project() ?? this.projects.projectId());
  private readonly currentProject = computed(() => {
    const p = this.projects.current();
    return p && p.id === this.projectId() ? p : null;
  });

  protected readonly scope = computed<KeyScope | null>(() => {
    if (this.kind() === 'organization') {
      const id = this.org.currentId();
      return id ? { kind: 'organization', id } : null;
    }
    const id = this.projectId();
    return id ? { kind: 'project', id } : null;
  });
  protected readonly canManage = computed(() =>
    this.kind() === 'organization'
      ? this.org.isOrgAdmin()
      : projectCapabilities(this.currentProject()?.myRole).isAdmin || this.org.isOrgAdmin(),
  );
  protected readonly title = computed(() =>
    this.kind() === 'organization'
      ? `Keys of ${this.org.current()?.organizationName ?? 'the organization'}`
      : `Keys of ${this.currentProject()?.name ?? 'this project'}`,
  );

  protected readonly keys = rxResource({
    params: () => (this.scope() && this.canManage() ? this.scope()! : undefined),
    stream: ({ params }) => this.api.apiKeys(params),
  });
  protected readonly busy = signal<ReadonlySet<string>>(new Set());

  protected readonly stateOf = (key: ApiKey) => keyState(key);
  protected readonly date = (iso: string) => formatDate(iso);
  protected readonly relative = (iso: string) => formatRelative(iso);

  protected async create(): Promise<void> {
    const scope = this.scope();
    if (!scope) return;
    const ref = this.dialogs.open<ApiKeyCreated, CreateKeyData, CreateApiKeyDialogComponent>(
      CreateApiKeyDialogComponent,
      {
        width: '560px',
        data: {
          scope,
          scopeLabel:
            scope.kind === 'organization'
              ? 'the whole organization'
              : (this.currentProject()?.name ?? 'this project'),
        },
      },
    );
    const created = await firstValueFrom(ref.closed);
    if (!created) return;
    this.keys.update((list) => [created, ...(list ?? [])]);
    const shown = this.dialogs.open<void, ApiKeyCreated, ApiKeyCreatedDialogComponent>(
      ApiKeyCreatedDialogComponent,
      { width: '600px', data: created, disableClose: true },
    );
    await firstValueFrom(shown.closed);
  }

  protected async revoke(key: ApiKey): Promise<void> {
    const scope = this.scope();
    if (!scope) return;
    const ok = await this.confirm.confirm({
      title: `Revoke “${key.name}”?`,
      message: 'Requests using this key fail immediately. This can’t be undone.',
      confirmLabel: 'Revoke key',
      tone: 'danger',
      details: [`Prefix ${key.prefix}`, `Scopes: ${key.scopes.join(', ')}`],
    });
    if (!ok) return;
    this.busy.update((s) => new Set(s).add(key.id));
    this.api.revokeApiKey(scope, key.id).subscribe({
      next: () => {
        this.busy.update((s) => {
          const next = new Set(s);
          next.delete(key.id);
          return next;
        });
        this.keys.update((list) =>
          list?.map((k) => (k.id === key.id ? { ...k, revokedAt: new Date().toISOString() } : k)),
        );
        this.toast.success('Key revoked', key.name);
      },
      error: () =>
        this.busy.update((s) => {
          const next = new Set(s);
          next.delete(key.id);
          return next;
        }),
    });
  }
}
