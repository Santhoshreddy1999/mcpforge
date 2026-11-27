import { HttpErrorResponse } from '@angular/common/http';
import type { LintReport, Problem } from '../models/api';

/** A failed Management API call, carrying the RFC 9457 problem document. */
export class ApiError extends Error {
  /** Set once a toast has been shown for this error so callers don't notify twice. */
  notified = false;

  constructor(
    readonly status: number,
    readonly problem: Problem,
    readonly url: string | null = null,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(problem.detail || problem.title);
    this.name = 'ApiError';
  }

  get code(): string {
    return this.problem.code;
  }

  get title(): string {
    return this.problem.title;
  }

  get detail(): string | undefined {
    return this.problem.detail;
  }

  get fieldErrors(): { field: string; message: string }[] {
    return this.problem.errors ?? [];
  }

  get lint(): LintReport | undefined {
    return this.problem.lint;
  }

  get isNetworkError(): boolean {
    return this.status === 0;
  }

  /** Message for one form field, matching either the exact field or its last path segment. */
  fieldError(field: string): string | undefined {
    return this.fieldErrors.find((e) => e.field === field || e.field.endsWith(`.${field}`))
      ?.message;
  }

  static fromHttpError(error: HttpErrorResponse): ApiError {
    const retryAfter = Number(error.headers?.get('Retry-After'));
    return new ApiError(
      error.status,
      toProblem(error),
      error.url,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
    );
  }

  static from(error: unknown): ApiError {
    if (error instanceof ApiError) return error;
    if (error instanceof HttpErrorResponse) return ApiError.fromHttpError(error);
    const message = error instanceof Error ? error.message : 'Unexpected error';
    return new ApiError(-1, {
      type: 'about:blank',
      title: 'Something went wrong',
      status: -1,
      code: 'client_error',
      detail: message,
    });
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

function toProblem(error: HttpErrorResponse): Problem {
  const body: unknown = error.error;
  if (isProblemLike(body)) {
    return {
      ...body,
      type: body.type ?? 'about:blank',
      title: body.title ?? defaultTitle(error.status),
      status: body.status ?? error.status,
      code: body.code ?? defaultCode(error.status),
    } as Problem;
  }
  const detail =
    typeof body === 'string' && body.length > 0 && body.length < 500 && !body.trim().startsWith('<')
      ? body
      : error.status === 0
        ? 'The MCPForge API could not be reached. Check your connection or whether the backend is running.'
        : undefined;
  return {
    type: 'about:blank',
    title: defaultTitle(error.status),
    status: error.status,
    code: defaultCode(error.status),
    detail,
  };
}

function isProblemLike(body: unknown): body is Partial<Problem> & Record<string, unknown> {
  return (
    typeof body === 'object' &&
    body !== null &&
    ('title' in body || 'code' in body || 'detail' in body)
  );
}

function defaultTitle(status: number): string {
  switch (status) {
    case 0:
      return 'Network error';
    case 400:
      return 'Invalid request';
    case 401:
      return 'Not signed in';
    case 403:
      return 'Permission denied';
    case 404:
      return 'Not found';
    case 409:
      return 'Conflict';
    case 413:
      return 'Request too large';
    case 422:
      return 'Validation failed';
    case 429:
      return 'Too many requests';
    case 502:
    case 503:
      return 'Service unavailable';
    default:
      return status >= 500 ? 'Server error' : 'Request failed';
  }
}

function defaultCode(status: number): string {
  switch (status) {
    case 0:
      return 'network_error';
    case 401:
      return 'unauthenticated';
    case 403:
      return 'forbidden';
    case 404:
      return 'not_found';
    case 409:
      return 'conflict';
    case 422:
      return 'validation_failed';
    case 429:
      return 'rate_limited';
    default:
      return status >= 500 ? 'server_error' : 'request_failed';
  }
}
