import { InjectionToken } from '@angular/core';

export interface TokenStorage {
  getRefreshToken(): string | null;
  setRefreshToken(token: string): void;
  clear(): void;
}

const REFRESH_TOKEN_KEY = 'mcpforge.refreshToken';

/**
 * Access tokens live only in memory. The refresh token is kept in localStorage so a reload
 * keeps the session; that makes it readable by any script running on the origin, which the
 * strict CSP (no inline or third-party scripts) and the backend's refresh-token rotation with
 * reuse detection are there to contain. See README "Token storage" for the trade-off.
 */
export class LocalTokenStorage implements TokenStorage {
  getRefreshToken(): string | null {
    try {
      return localStorage.getItem(REFRESH_TOKEN_KEY);
    } catch {
      return null;
    }
  }

  setRefreshToken(token: string): void {
    try {
      localStorage.setItem(REFRESH_TOKEN_KEY, token);
    } catch {
      /* storage unavailable (private mode): the session lasts for this tab only */
    }
  }

  clear(): void {
    try {
      localStorage.removeItem(REFRESH_TOKEN_KEY);
    } catch {
      /* ignore */
    }
  }
}

export const TOKEN_STORAGE = new InjectionToken<TokenStorage>('TOKEN_STORAGE', {
  providedIn: 'root',
  factory: () => new LocalTokenStorage(),
});
