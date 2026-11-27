import { Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiError } from '../../core/api/api-error';
import { SessionService } from '../../core/auth/session.service';
import { ButtonComponent } from '../../shared/ui/button';
import { CalloutComponent } from '../../shared/ui/card';
import { InputComponent } from '../../shared/ui/form/input';
import { AuthLayoutComponent } from './auth-layout';
import { safeReturnUrl } from './login.page';

export const MIN_PASSWORD_LENGTH = 12;

@Component({
  selector: 'mf-register-page',
  imports: [AuthLayoutComponent, InputComponent, ButtonComponent, CalloutComponent, RouterLink],
  template: `
    <mf-auth-layout>
      <h1 class="text-xl font-semibold tracking-tight text-fg">Create your account</h1>
      <p class="mt-1.5 text-[13px] text-fg-muted">
        You’ll get an organization of your own to invite teammates into later.
      </p>

      @if (error(); as e) {
        <mf-callout tone="danger" class="mt-6" [title]="e.title">{{ message(e) }}</mf-callout>
      }

      <form class="mt-6 space-y-4" (submit)="submit($event)" novalidate>
        <mf-input
          label="Your name"
          autocomplete="name"
          placeholder="Ada Lovelace"
          [(value)]="displayName"
          [error]="fieldError('displayName')"
          [required]="true"
        />
        <mf-input
          label="Work email"
          type="email"
          autocomplete="email"
          placeholder="you@company.com"
          [(value)]="email"
          [error]="fieldError('email')"
          [required]="true"
        />
        <mf-input
          label="Password"
          type="password"
          autocomplete="new-password"
          [(value)]="password"
          [error]="fieldError('password')"
          [hint]="passwordHint()"
          [required]="true"
        />
        <mf-input
          label="Organization name"
          autocomplete="organization"
          placeholder="Acme Platform Team"
          hint="You can rename it later in Settings."
          [(value)]="organizationName"
          [optional]="true"
          [error]="fieldError('organizationName')"
        />
        <button mfButton type="submit" [block]="true" [loading]="pending()">Create account</button>
      </form>

      <p class="mt-6 text-center text-[13px] text-fg-muted">
        Already have an account?
        <a
          routerLink="/login"
          [queryParams]="returnUrl() ? { returnUrl: returnUrl() } : null"
          class="mf-link"
          >Sign in</a
        >
      </p>
    </mf-auth-layout>
  `,
})
export class RegisterPage {
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);

  readonly returnUrl = input<string | undefined>();

  protected readonly displayName = signal('');
  protected readonly email = signal('');
  protected readonly password = signal('');
  protected readonly organizationName = signal('');
  protected readonly pending = signal(false);
  protected readonly touched = signal(false);
  protected readonly error = signal<ApiError | null>(null);

  protected readonly passwordHint = computed(() => {
    const remaining = MIN_PASSWORD_LENGTH - this.password().length;
    return remaining > 0
      ? `At least ${MIN_PASSWORD_LENGTH} characters — ${remaining} to go.`
      : 'Looks good.';
  });

  private readonly localErrors = computed<Record<string, string | null>>(() => ({
    displayName: this.displayName().trim() ? null : 'Tell us what to call you.',
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.email().trim())
      ? null
      : 'Enter a valid email address.',
    password:
      this.password().length >= MIN_PASSWORD_LENGTH
        ? null
        : `Use at least ${MIN_PASSWORD_LENGTH} characters.`,
    organizationName: null,
  }));

  protected fieldError(field: string): string | null {
    const server = this.error()?.fieldError(field);
    if (server) return server;
    return this.touched() ? (this.localErrors()[field] ?? null) : null;
  }

  protected submit(event: Event): void {
    event.preventDefault();
    this.touched.set(true);
    if (Object.values(this.localErrors()).some(Boolean) || this.pending()) return;
    this.pending.set(true);
    this.error.set(null);
    this.session
      .register({
        displayName: this.displayName().trim(),
        email: this.email().trim(),
        password: this.password(),
        organizationName: this.organizationName().trim() || undefined,
      })
      .subscribe({
        next: () => void this.router.navigateByUrl(safeReturnUrl(this.returnUrl())),
        error: (err: unknown) => {
          this.pending.set(false);
          this.error.set(ApiError.from(err));
        },
      });
  }

  protected message(error: ApiError): string {
    if (error.isNetworkError)
      return 'The MCPForge backend can’t be reached. Check that it is running and try again.';
    if (error.status === 403 || error.code === 'registration_disabled') {
      return 'Self-service registration is turned off on this installation. Ask an administrator to add you to an organization.';
    }
    if (error.status === 409)
      return error.detail ?? 'An account with this email already exists. Sign in instead.';
    return error.detail ?? error.title;
  }
}
