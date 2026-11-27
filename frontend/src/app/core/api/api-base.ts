import { HttpClient, HttpParams } from '@angular/common/http';
import { InjectionToken, inject } from '@angular/core';
import { environment } from '../../../environments/environment';

export const API_BASE_URL = new InjectionToken<string>('API_BASE_URL', {
  providedIn: 'root',
  factory: () => environment.apiBaseUrl,
});

type ParamValue = string | number | boolean | null | undefined;

/** Builds query parameters, dropping empty values so the backend applies its defaults. */
export function toParams(values: Record<string, ParamValue | ParamValue[]>): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== null && item !== undefined && item !== '')
          params = params.append(key, String(item));
      }
    } else if (value !== null && value !== undefined && value !== '') {
      params = params.set(key, String(value));
    }
  }
  return params;
}

/** Shared base for domain API services. */
export abstract class ApiService {
  protected readonly http = inject(HttpClient);
  protected readonly base = inject(API_BASE_URL);

  protected url(path: string): string {
    return `${this.base}${path}`;
  }
}

export function isApiUrl(url: string, base: string): boolean {
  if (url.startsWith(base)) return true;
  try {
    const parsed = new URL(url, globalThis.location?.origin ?? 'http://localhost');
    return parsed.pathname.startsWith(base);
  } catch {
    return false;
  }
}

export function enc(segment: string | number): string {
  return encodeURIComponent(String(segment));
}
