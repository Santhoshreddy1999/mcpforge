import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { ApiError } from '../../core/api/api-error';
import { UsersApi } from '../../core/api/organizations.api';
import { SessionService } from '../../core/auth/session.service';
import { ToastService } from '../../core/notify/toast.service';
import { formatDate, formatRelative } from '../../core/util/format';
import { roleLabel } from '../../core/util/roles';
import { BadgeComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CardComponent } from '../../shared/ui/card';
import { InputComponent } from '../../shared/ui/form/input';
import { AvatarComponent } from '../../shared/ui/misc';

@Component({
  selector: 'mf-profile-settings',
  imports: [BadgeComponent, ButtonComponent, CardComponent, InputComponent, AvatarComponent],
  template: `
    @if (session.user(); as u) {
      <div class="space-y-4">
        <mf-card
          title="Profile"
          description="How you appear in audit logs, approvals and member lists."
        >
          <form class="space-y-4" (submit)="$event.preventDefault(); save()">
            <div class="flex items-center gap-4">
              <mf-avatar [name]="u.displayName || u.email" size="md" />
              <div class="min-w-0">
                <p class="truncate text-sm font-semibold text-fg">{{ u.displayName }}</p>
                <p class="truncate text-xs text-fg-muted">{{ u.email }}</p>
              </div>
            </div>
            <div class="grid gap-4 sm:grid-cols-2">
              <mf-input
                label="Display name"
                [(value)]="displayName"
                [required]="true"
                [maxlength]="100"
                [error]="nameError()"
                autocomplete="name"
                data-testid="profile-name"
              />
              <mf-input
                label="Email"
                [value]="u.email"
                [readonly]="true"
                hint="Sign-in address; it can’t be changed here."
              />
            </div>
            <div class="flex justify-end">
              <button
                mfButton
                variant="primary"
                type="submit"
                [loading]="saving()"
                [disabled]="!dirty() || !!nameError()"
                data-testid="save-profile"
              >
                Save profile
              </button>
            </div>
          </form>
        </mf-card>

        <mf-card title="Account" icon="user">
          <dl class="grid gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2">
            <div>
              <dt class="text-xs text-fg-subtle">Member since</dt>
              <dd class="text-fg">{{ date(u.createdAt) }}</dd>
            </div>
            <div>
              <dt class="text-xs text-fg-subtle">Last sign-in</dt>
              <dd class="text-fg">{{ u.lastLoginAt ? relative(u.lastLoginAt) : '—' }}</dd>
            </div>
          </dl>
          <p class="mf-label mt-5">Organizations</p>
          <ul class="divide-y divide-line rounded-lg border border-line">
            @for (m of session.memberships(); track m.organizationId) {
              <li class="flex items-center gap-3 px-3 py-2 text-[13px]">
                <span class="min-w-0 flex-1 truncate text-fg">{{ m.organizationName }}</span>
                <span class="font-mono text-2xs text-fg-subtle">{{ m.organizationSlug }}</span>
                <mf-badge>{{ role(m.role) }}</mf-badge>
              </li>
            } @empty {
              <li class="px-3 py-2 text-xs text-fg-subtle">
                You aren’t a member of any organization.
              </li>
            }
          </ul>
        </mf-card>
      </div>
    }
  `,
})
export class ProfileSettingsPage {
  protected readonly session = inject(SessionService);
  private readonly api = inject(UsersApi);
  private readonly toast = inject(ToastService);

  protected readonly displayName = linkedSignal(() => this.session.user()?.displayName ?? '');
  protected readonly saving = signal(false);
  protected readonly serverError = signal<string | null>(null);
  protected readonly dirty = computed(
    () => this.displayName().trim() !== (this.session.user()?.displayName ?? ''),
  );
  protected readonly nameError = computed(() =>
    this.displayName().trim() ? this.serverError() : 'Enter a display name.',
  );

  protected readonly date = (iso: string) => formatDate(iso);
  protected readonly relative = (iso: string) => formatRelative(iso);
  protected readonly role = roleLabel;

  protected save(): void {
    if (!this.dirty() || this.nameError()) return;
    this.saving.set(true);
    this.serverError.set(null);
    this.api.updateMe(this.displayName().trim()).subscribe({
      next: (user) => {
        this.saving.set(false);
        this.session.updateUser(user);
        this.toast.success('Profile saved');
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.serverError.set(ApiError.from(err).fieldError('displayName') ?? null);
      },
    });
  }
}
