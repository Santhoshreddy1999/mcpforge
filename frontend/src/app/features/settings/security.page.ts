import { Component, computed, inject, signal } from '@angular/core';
import { ApiError } from '../../core/api/api-error';
import { UsersApi } from '../../core/api/organizations.api';
import { SessionService } from '../../core/auth/session.service';
import { ButtonComponent } from '../../shared/ui/button';
import { CalloutComponent, CardComponent } from '../../shared/ui/card';
import { InputComponent } from '../../shared/ui/form/input';

const MIN_PASSWORD = 12;

/** Password strength hints shown while typing; the backend only enforces the length. */
export function passwordIssues(password: string, email = ''): string[] {
  const issues: string[] = [];
  if (password.length < MIN_PASSWORD)
    issues.push(`At least ${MIN_PASSWORD} characters (${password.length} so far)`);
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  if (password && classes < 3) issues.push('Mix upper- and lowercase letters, digits or symbols');
  const local = email.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && password.toLowerCase().includes(local))
    issues.push('Avoid your email address');
  return issues;
}

@Component({
  selector: 'mf-security-settings',
  imports: [ButtonComponent, CalloutComponent, CardComponent, InputComponent],
  template: `
    <div class="space-y-4">
      <mf-card
        title="Change password"
        description="Changing it signs you out everywhere, including this browser."
      >
        <form class="max-w-md space-y-4" (submit)="$event.preventDefault(); submit()">
          <input
            type="text"
            class="hidden"
            autocomplete="username"
            [value]="session.user()?.email ?? ''"
            aria-hidden="true"
            tabindex="-1"
          />
          <mf-input
            label="Current password"
            type="password"
            autocomplete="current-password"
            [required]="true"
            [(value)]="current"
            [error]="currentError()"
            data-testid="current-password"
          />
          <mf-input
            label="New password"
            type="password"
            autocomplete="new-password"
            [required]="true"
            [(value)]="next"
            [error]="attempted() && issues().length ? issues()[0] : null"
            data-testid="new-password"
          />
          @if (next() && issues().length) {
            <ul class="-mt-2 space-y-0.5 text-xs text-fg-subtle">
              @for (issue of issues(); track issue) {
                <li>· {{ issue }}</li>
              }
            </ul>
          }
          <mf-input
            label="Confirm new password"
            type="password"
            autocomplete="new-password"
            [required]="true"
            [(value)]="confirm"
            [error]="mismatch()"
          />
          @if (error(); as e) {
            <mf-callout tone="danger" [title]="e.title">{{ e.detail }}</mf-callout>
          }
          <button
            mfButton
            variant="primary"
            type="submit"
            icon="lock"
            [loading]="busy()"
            [disabled]="!current() || !next() || !confirm()"
            data-testid="change-password"
          >
            Change password
          </button>
        </form>
      </mf-card>

      <mf-card title="How sessions work" icon="shield-check">
        <ul class="space-y-2 text-[13px] text-fg-muted">
          <li>
            Access tokens live for 15 minutes and are kept in memory only, so they never touch disk.
          </li>
          <li>
            A refresh token (14 days) is stored in this browser to keep you signed in across
            reloads. It rotates on every use; reusing an old one revokes the whole session.
          </li>
          <li>Five failed sign-ins lock the account for 15 minutes.</li>
          <li>
            API keys for automation are managed under <strong class="text-fg">API keys</strong> and
            can never approve tools or versions.
          </li>
        </ul>
      </mf-card>
    </div>
  `,
})
export class SecuritySettingsPage {
  protected readonly session = inject(SessionService);
  private readonly api = inject(UsersApi);

  protected readonly current = signal('');
  protected readonly next = signal('');
  protected readonly confirm = signal('');
  protected readonly attempted = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<ApiError | null>(null);

  protected readonly issues = computed(() => {
    const issues = passwordIssues(this.next(), this.session.user()?.email);
    return this.next() && this.next() === this.current()
      ? ['Choose a password different from the current one', ...issues]
      : issues;
  });
  private readonly blocked = computed(
    () => this.next().length < MIN_PASSWORD || this.next() === this.current(),
  );
  protected readonly mismatch = computed(() =>
    this.confirm() && this.confirm() !== this.next() ? 'The passwords don’t match.' : null,
  );
  protected readonly currentError = computed(
    () => this.error()?.fieldError('currentPassword') ?? null,
  );

  protected submit(): void {
    this.attempted.set(true);
    if (this.blocked() || this.mismatch() || !this.current()) return;
    this.busy.set(true);
    this.error.set(null);
    this.api.changePassword(this.current(), this.next()).subscribe({
      next: () => {
        this.busy.set(false);
        this.session.logout('password_changed');
      },
      error: (err: unknown) => {
        this.busy.set(false);
        this.error.set(ApiError.from(err));
      },
    });
  }
}
