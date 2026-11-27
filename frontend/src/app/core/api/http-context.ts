import { HttpContext, HttpContextToken } from '@angular/common/http';

/** Do not attach the access token nor attempt a refresh (public auth endpoints). */
export const SKIP_AUTH = new HttpContextToken<boolean>(() => false);

/** The caller renders the error itself; never show a toast. */
export const SILENT_ERRORS = new HttpContextToken<boolean>(() => false);

/** Internal marker: the request was already retried after a token refresh. */
export const AUTH_RETRIED = new HttpContextToken<boolean>(() => false);

export function silent(context = new HttpContext()): HttpContext {
  return context.set(SILENT_ERRORS, true);
}

export function publicEndpoint(context = new HttpContext()): HttpContext {
  return context.set(SKIP_AUTH, true).set(SILENT_ERRORS, true);
}
