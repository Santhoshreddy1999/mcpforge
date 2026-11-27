import { HttpErrorResponse, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { Observable, catchError, of, switchMap, throwError } from 'rxjs';
import { API_BASE_URL, isApiUrl } from '../api/api-base';
import { AUTH_RETRIED, SKIP_AUTH } from '../api/http-context';
import { SessionService } from './session.service';

/**
 * Attaches the in-memory access token to API requests. A request that fails with 401 triggers
 * one shared token refresh and is retried exactly once; if the refresh is rejected the session
 * ends (see `SessionService.expire`).
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const base = inject(API_BASE_URL);
  if (req.context.get(SKIP_AUTH) || !isApiUrl(req.url, base)) return next(req);

  const session = inject(SessionService);
  const withToken = (request: HttpRequest<unknown>, token: string | null) =>
    token ? request.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : request;

  const token$: Observable<string | null> =
    session.hasValidAccessToken() || !session.hasRefreshToken()
      ? of(session.getAccessToken())
      : session.refreshAccessToken();

  return token$.pipe(
    switchMap((token) =>
      next(withToken(req, token)).pipe(
        catchError((error: unknown) => {
          if (
            !(error instanceof HttpErrorResponse) ||
            error.status !== 401 ||
            req.context.get(AUTH_RETRIED)
          ) {
            return throwError(() => error);
          }
          if (!session.hasRefreshToken()) {
            session.expire();
            return throwError(() => error);
          }
          const current = session.getAccessToken();
          const fresh$ =
            current && current !== token && session.hasValidAccessToken()
              ? of(current)
              : session.refreshAccessToken();
          return fresh$.pipe(
            switchMap((fresh) => {
              const retry = req.clone({ context: req.context.set(AUTH_RETRIED, true) });
              return next(withToken(retry, fresh));
            }),
          );
        }),
      ),
    ),
  );
};
