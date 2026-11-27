import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, map, of, switchMap, throwError } from 'rxjs';
import { ToastService } from '../notify/toast.service';
import { ApiError } from './api-error';
import { SILENT_ERRORS } from './http-context';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Converts failed responses into a typed {@link ApiError} (RFC 9457 problem document) and
 * reports failures nobody is going to render inline: outages, rate limits and failed
 * mutations. Reads render their own error states, so 4xx on GET stays quiet.
 */
export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const toast = inject(ToastService);
  return next(req).pipe(
    catchError((error: unknown) => {
      if (!(error instanceof HttpErrorResponse)) return throwError(() => error);
      return normalize(error).pipe(
        switchMap((apiError) => {
          if (!req.context.get(SILENT_ERRORS) && shouldToast(req.method, apiError.status)) {
            toast.apiError(apiError);
          }
          return throwError(() => apiError);
        }),
      );
    }),
  );
};

function shouldToast(method: string, status: number): boolean {
  if (status === 401) return false;
  if (status === 0 || status >= 500 || status === 429) return true;
  return MUTATING.has(method.toUpperCase());
}

/** Blob downloads deliver problem documents as Blobs; parse them so callers see the detail. */
function normalize(error: HttpErrorResponse) {
  const body: unknown = error.error;
  if (typeof Blob !== 'undefined' && body instanceof Blob && body.type.includes('json')) {
    return from(body.text()).pipe(
      map((text) => {
        try {
          return ApiError.fromHttpError(
            new HttpErrorResponse({
              error: JSON.parse(text),
              headers: error.headers,
              status: error.status,
              statusText: error.statusText,
              url: error.url ?? undefined,
            }),
          );
        } catch {
          return ApiError.fromHttpError(error);
        }
      }),
      catchError(() => of(ApiError.fromHttpError(error))),
    );
  }
  return of(ApiError.fromHttpError(error));
}
