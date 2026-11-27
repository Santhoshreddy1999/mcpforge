import { Component, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiError } from '../../core/api/api-error';
import { SessionService } from '../../core/auth/session.service';
import { ButtonComponent } from '../../shared/ui/button';
import { CalloutComponent } from '../../shared/ui/card';
import { InputComponent } from '../../shared/ui/form/input';
import { AuthLayoutComponent } from './auth-layout';

@Component({
  selector: 'mf-login-page',
  imports: [AuthLayoutComponent, InputComponent, ButtonComponent, CalloutComponent, RouterLink],
  template: `
    <mf-auth-layout>
      <h1 class="text-xl font-semibold tracking-tight text-fg">Sign in to MCPForge</h1>
      <p class="mt-1.5 text-[13px] text-fg-muted">
        Welcome back. Pick up your servers where you left them.
      </p>

      @if (error(); as e) {
        <mf-callout tone="danger" class="mt-6" [title]="e.title" data-testid="login-error">{{
          message(e)
        }}</mf-callout>
      }

      <form class="mt-6 space-y-4" (submit)="submit($event)" novalidate>
        <mf-input
          label="Email"
          type="email"
          autocomplete="username"
          placeholder="you@company.com"
          [(value)]="email"
          [error]="touched() && !email().trim() ? 'Enter your email address.' : null"
          [required]="true"
          name="email"
        />
        <mf-input
          label="Password"
          type="password"
          autocomplete="current-password"
          [(value)]="password"
          [error]="touched() && !password() ? 'Enter your password.' : null"
          [required]="true"
          name="password"
        />
        <button
          mfButton
          type="submit"
          [block]="true"
          [loading]="pending()"
          data-testid="login-submit"
        >
          Sign in
        </button>
      </form>

      <p class="mt-6 text-center text-[13px] text-fg-muted">
        New to MCPForge?
        <a
          routerLink="/register"
          [queryParams]="returnUrl() ? { returnUrl: returnUrl() } : null"
          class="mf-link"
          >Create an account</a
        >
      </p>
    </mf-auth-layout>
  `,
})
export class LoginPage {
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);

  readonly returnUrl = input<string | undefined>();

  protected readonly email = signal('');
  protected readonly password = signal('');
  protected readonly pending = signal(false);
  protected readonly touched = signal(false);
  protected readonly error = signal<ApiError | null>(null);

  protected submit(event: Event): void {
    event.preventDefault();
    this.touched.set(true);
    if (!this.email().trim() || !this.password() || this.pending()) return;
    this.pending.set(true);
    this.error.set(null);
    this.session.login(this.email().trim(), this.password()).subscribe({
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
    if (error.status === 401) return 'The email or password is incorrect.';
    if (error.status === 423 || error.code === 'account_locked') {
      return error.detail ?? 'Too many failed attempts. The account is locked for 15 minutes.';
    }
    return error.detail ?? error.title;
  }
}

/** Only same-origin paths, never protocol-relative URLs. */
export function safeReturnUrl(url: string | null | undefined): string {
  if (
    !url ||
    !url.startsWith('/') ||
    url.startsWith('//') ||
    url.startsWith('/login') ||
    url.startsWith('/register')
  ) {
    return '/overview';
  }
  return url;
}
