import { Injectable, signal } from '@angular/core';
import { ApiError } from '../api/api-error';

export type ToastKind = 'success' | 'error' | 'warning' | 'info';

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  message?: string;
  action?: ToastAction;
  duration: number;
}

export interface ToastInput {
  kind: ToastKind;
  title: string;
  message?: string;
  action?: ToastAction;
  duration?: number;
}

interface TimerState {
  handle: ReturnType<typeof setTimeout> | null;
  remaining: number;
  startedAt: number;
}

const MAX_TOASTS = 5;

@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly _toasts = signal<Toast[]>([]);
  private readonly timers = new Map<number, TimerState>();
  private nextId = 1;

  readonly toasts = this._toasts.asReadonly();

  show(input: ToastInput): number {
    const id = this.nextId++;
    const duration = input.duration ?? (input.kind === 'error' ? 8000 : 4500);
    const toast: Toast = { ...input, id, duration };
    this._toasts.update((list) => [...list, toast].slice(-MAX_TOASTS));
    if (duration > 0) this.startTimer(id, duration);
    return id;
  }

  success(title: string, message?: string): number {
    return this.show({ kind: 'success', title, message });
  }

  info(title: string, message?: string): number {
    return this.show({ kind: 'info', title, message });
  }

  warning(title: string, message?: string): number {
    return this.show({ kind: 'warning', title, message });
  }

  error(title: string, message?: string): number {
    return this.show({ kind: 'error', title, message });
  }

  /** Shows an API failure once, even if several layers try to report it. */
  apiError(error: unknown, title?: string): void {
    const apiError = ApiError.from(error);
    if (apiError.notified) return;
    apiError.notified = true;
    this.show({
      kind: 'error',
      title: title ?? apiError.title,
      message: describeApiError(apiError),
    });
  }

  dismiss(id: number): void {
    const timer = this.timers.get(id);
    if (timer?.handle) clearTimeout(timer.handle);
    this.timers.delete(id);
    this._toasts.update((list) => list.filter((t) => t.id !== id));
  }

  pause(id: number): void {
    const timer = this.timers.get(id);
    if (!timer?.handle) return;
    clearTimeout(timer.handle);
    timer.handle = null;
    timer.remaining -= Date.now() - timer.startedAt;
  }

  resume(id: number): void {
    const timer = this.timers.get(id);
    if (!timer || timer.handle) return;
    this.startTimer(id, Math.max(timer.remaining, 1200));
  }

  private startTimer(id: number, ms: number): void {
    const handle = setTimeout(() => this.dismiss(id), ms);
    this.timers.set(id, { handle, remaining: ms, startedAt: Date.now() });
  }
}

export function describeApiError(error: ApiError): string {
  const parts: string[] = [];
  if (error.detail && error.detail !== error.title) parts.push(error.detail);
  for (const fieldError of error.fieldErrors.slice(0, 3))
    parts.push(`${fieldError.field}: ${fieldError.message}`);
  if (error.lint?.errors)
    parts.push(
      `${error.lint.errors} lint error${error.lint.errors === 1 ? '' : 's'} must be fixed first.`,
    );
  if (error.status === 429 && error.retryAfterSeconds)
    parts.push(`Try again in ${error.retryAfterSeconds}s.`);
  return parts.join(' ');
}
