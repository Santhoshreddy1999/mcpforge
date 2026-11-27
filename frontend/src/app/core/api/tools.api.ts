import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type { ExecutionResult, Tool, ToolQuery, ToolRevision, UUID } from '../models/api';
import type { ToolSpec } from '../models/manifest';
import { ApiService, enc, toParams } from './api-base';
import { silent } from './http-context';

@Injectable({ providedIn: 'root' })
export class ToolsApi extends ApiService {
  private path(projectId: UUID, suffix = ''): string {
    return this.url(`/projects/${enc(projectId)}/tools${suffix}`);
  }

  list(projectId: UUID, query: ToolQuery = {}): Observable<Tool[]> {
    return this.http.get<Tool[]>(this.path(projectId), {
      params: toParams({ q: query.q?.trim(), enabled: query.enabled, operation: query.operation }),
    });
  }

  create(projectId: UUID, spec: ToolSpec): Observable<Tool> {
    return this.http.post<Tool>(this.path(projectId), stripApproval(spec), { context: silent() });
  }

  bulkCreate(projectId: UUID, tools: ToolSpec[]): Observable<Tool[]> {
    return this.http.post<Tool[]>(
      this.path(projectId, '/bulk'),
      { tools: tools.map(stripApproval) },
      { context: silent() },
    );
  }

  get(projectId: UUID, toolId: UUID): Observable<Tool> {
    return this.http.get<Tool>(this.path(projectId, `/${enc(toolId)}`));
  }

  update(projectId: UUID, toolId: UUID, spec: ToolSpec, changeNote?: string): Observable<Tool> {
    return this.http.put<Tool>(
      this.path(projectId, `/${enc(toolId)}`),
      { ...stripApproval(spec), changeNote: changeNote?.trim() || undefined },
      { context: silent() },
    );
  }

  patch(
    projectId: UUID,
    toolId: UUID,
    body: { enabled?: boolean; position?: number },
  ): Observable<Tool> {
    return this.http.patch<Tool>(this.path(projectId, `/${enc(toolId)}`), body);
  }

  duplicate(projectId: UUID, toolId: UUID, name?: string): Observable<Tool> {
    return this.http.post<Tool>(
      this.path(projectId, `/${enc(toolId)}/duplicate`),
      { name },
      { context: silent() },
    );
  }

  approve(projectId: UUID, toolId: UUID, note?: string): Observable<Tool> {
    return this.http.post<Tool>(this.path(projectId, `/${enc(toolId)}/approve`), {
      note: note || undefined,
    });
  }

  reject(projectId: UUID, toolId: UUID, note?: string): Observable<Tool> {
    return this.http.post<Tool>(this.path(projectId, `/${enc(toolId)}/reject`), {
      note: note || undefined,
    });
  }

  delete(projectId: UUID, toolId: UUID): Observable<void> {
    return this.http.delete<void>(this.path(projectId, `/${enc(toolId)}`), { context: silent() });
  }

  revisions(projectId: UUID, toolId: UUID): Observable<ToolRevision[]> {
    return this.http.get<ToolRevision[]>(this.path(projectId, `/${enc(toolId)}/revisions`));
  }

  test(
    projectId: UUID,
    toolId: UUID,
    args: Record<string, unknown>,
    environment?: string,
  ): Observable<ExecutionResult> {
    return this.http.post<ExecutionResult>(
      this.path(projectId, `/${enc(toolId)}/test`),
      { arguments: args, environment },
      { context: silent() },
    );
  }
}

/** The backend ignores `approval` in request bodies; it only changes through approve/reject. */
function stripApproval(spec: ToolSpec): ToolSpec {
  const { approval: _ignored, ...rest } = spec;
  return rest;
}
