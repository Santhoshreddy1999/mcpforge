import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  Observable,
  catchError,
  finalize,
  firstValueFrom,
  map,
  shareReplay,
  tap,
  throwError,
} from 'rxjs';
import { AuthApi } from '../api/auth.api';
import type { AuthResponse, Membership, RegisterRequest, User } from '../models/api';
import { ToastService } from '../notify/toast.service';
import { TOKEN_STORAGE } from './token-storage';

/** Refresh slightly before the 15-minute access token actually expires. */
const EXPIRY_SKEW_MS = 20_000;

export type LogoutReason = 'signed_out' | 'expired' | 'password_changed';

@Injectable({ providedIn: 'root' })
export class SessionService {
  private readonly api = inject(AuthApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly storage = inject(TOKEN_STORAGE);

  private readonly _user = signal<User | null>(null);
  private readonly _memberships = signal<Membership[]>([]);
  private accessToken: string | null = null;
  private accessTokenExpiresAt = 0;
  private refreshInFlight: Observable<string> | null = null;

  readonly user = this._user.asReadonly();
  readonly memberships = this._memberships.asReadonly();
  readonly isAuthenticated = computed(() => this._user() !== null);
  readonly initials = computed(() =>
    initialsOf(this._user()?.displayName ?? this._user()?.email ?? ''),
  );

  getAccessToken(): string | null {
    return this.accessToken;
  }

  hasValidAccessToken(): boolean {
    return this.accessToken !== null && Date.now() < this.accessTokenExpiresAt - EXPIRY_SKEW_MS;
  }

  hasRefreshToken(): boolean {
    return this.storage.getRefreshToken() !== null;
  }

  login(email: string, password: string): Observable<User> {
    return this.api.login(email, password).pipe(
      tap((res) => this.applyAuth(res)),
      map((res) => res.user),
    );
  }

  register(body: RegisterRequest): Observable<User> {
    return this.api.register(body).pipe(
      tap((res) => this.applyAuth(res)),
      map((res) => res.user),
    );
  }

  /** Restores the session from the stored refresh token. Never rejects. */
  async restore(): Promise<void> {
    if (!this.hasRefreshToken()) return;
    try {
      await firstValueFrom(this.refreshAccessToken());
    } catch {
      /* stays signed out; the login page explains nothing more is needed */
    }
  }

  /**
   * Exchanges the refresh token for a new access token. Concurrent callers share a single
   * in-flight request so a burst of 401s triggers exactly one rotation (re-using a rotated
   * refresh token would revoke the whole token family).
   */
  refreshAccessToken(): Observable<string> {
    if (this.refreshInFlight) return this.refreshInFlight;
    const refreshToken = this.storage.getRefreshToken();
    if (!refreshToken) {
      return throwError(
        () => new HttpErrorResponse({ status: 401, statusText: 'No refresh token' }),
      );
    }
    this.refreshInFlight = this.api.refresh(refreshToken).pipe(
      tap((res) => this.applyAuth(res)),
      map((res) => res.accessToken),
      catchError((error: unknown) => {
        if (isCredentialRejection(error)) this.expire();
        return throwError(() => error);
      }),
      finalize(() => (this.refreshInFlight = null)),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    return this.refreshInFlight;
  }

  updateUser(user: User): void {
    this._user.set(user);
  }

  setMemberships(memberships: Membership[]): void {
    this._memberships.set(memberships);
  }

  logout(reason: LogoutReason = 'signed_out'): void {
    const refreshToken = this.storage.getRefreshToken();
    if (refreshToken && reason === 'signed_out') {
      this.api.logout(refreshToken).subscribe({ error: () => undefined });
    }
    this.clear();
    if (reason === 'password_changed') {
      this.toast.success('Password changed', 'Sign in again with your new password.');
    }
    void this.router.navigate(['/login']);
  }

  /** The refresh token was rejected: drop the session and send the user to sign in again. */
  expire(): void {
    const wasSignedIn = this._user() !== null;
    this.clear();
    if (wasSignedIn) {
      this.toast.warning('Session expired', 'Sign in again to continue where you left off.');
      const returnUrl = this.router.url;
      void this.router.navigate(['/login'], {
        queryParams: returnUrl && !returnUrl.startsWith('/login') ? { returnUrl } : {},
      });
    }
  }

  private applyAuth(res: AuthResponse): void {
    this.accessToken = res.accessToken;
    this.accessTokenExpiresAt = Date.now() + res.expiresIn * 1000;
    this.storage.setRefreshToken(res.refreshToken);
    this._user.set(res.user);
    this._memberships.set(res.memberships);
  }

  private clear(): void {
    this.accessToken = null;
    this.accessTokenExpiresAt = 0;
    this.storage.clear();
    this._user.set(null);
    this._memberships.set([]);
  }
}

/** Network failures and outages must not sign the user out; only an explicit rejection does. */
function isCredentialRejection(error: unknown): boolean {
  const status =
    error instanceof HttpErrorResponse ? error.status : (error as { status?: number })?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 429;
}

export function initialsOf(name: string): string {
  const parts = name
    .replace(/@.*/, '')
    .split(/[\s._-]+/)
    .filter(Boolean);
  const letters =
    parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}
