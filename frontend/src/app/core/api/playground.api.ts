import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type {
  Catalog,
  CreatePlaygroundSession,
  ExecutionResult,
  PlaygroundSession,
  TraceEvent,
} from '../models/api';
import { ApiService, enc, toParams } from './api-base';
import { silent } from './http-context';

@Injectable({ providedIn: 'root' })
export class PlaygroundApi extends ApiService {
  private path(sessionId: string, suffix = ''): string {
    return this.url(`/playground/sessions/${enc(sessionId)}${suffix}`);
  }

  createSession(body: CreatePlaygroundSession): Observable<PlaygroundSession> {
    return this.http.post<PlaygroundSession>(this.url('/playground/sessions'), body, {
      context: silent(),
    });
  }

  catalog(sessionId: string): Observable<Catalog> {
    return this.http.get<Catalog>(this.path(sessionId, '/catalog'));
  }

  callTool(
    sessionId: string,
    name: string,
    args: Record<string, unknown>,
  ): Observable<ExecutionResult> {
    return this.http.post<ExecutionResult>(
      this.path(sessionId, '/tools/call'),
      { name, arguments: args },
      { context: silent() },
    );
  }

  readResource(sessionId: string, uri: string): Observable<ExecutionResult> {
    return this.http.post<ExecutionResult>(
      this.path(sessionId, '/resources/read'),
      { uri },
      { context: silent() },
    );
  }

  getPrompt(
    sessionId: string,
    name: string,
    args: Record<string, string>,
  ): Observable<ExecutionResult> {
    return this.http.post<ExecutionResult>(
      this.path(sessionId, '/prompts/get'),
      { name, arguments: args },
      { context: silent() },
    );
  }

  ping(sessionId: string): Observable<{ ok: boolean; durationMs: number }> {
    return this.http.post<{ ok: boolean; durationMs: number }>(
      this.path(sessionId, '/ping'),
      {},
      { context: silent() },
    );
  }

  trace(sessionId: string, after?: number): Observable<{ events: TraceEvent[] }> {
    return this.http.get<{ events: TraceEvent[] }>(this.path(sessionId, '/trace'), {
      params: toParams({ after }),
      context: silent(),
    });
  }

  deleteSession(sessionId: string): Observable<void> {
    return this.http.delete<void>(this.path(sessionId), { context: silent() });
  }
}
