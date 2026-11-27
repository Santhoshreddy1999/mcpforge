import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type {
  ApiKey,
  ApiKeyCreated,
  AuditEvent,
  AuditQuery,
  CreateApiKey,
  Page,
  ProjectPermission,
  ProjectRole,
  RepositoryLink,
  UUID,
} from '../models/api';
import { ApiService, enc, toParams } from './api-base';
import { silent } from './http-context';

export type KeyScope = { kind: 'project'; id: UUID } | { kind: 'organization'; id: UUID };

@Injectable({ providedIn: 'root' })
export class AccessApi extends ApiService {
  private keysPath(scope: KeyScope, suffix = ''): string {
    const owner = scope.kind === 'project' ? 'projects' : 'organizations';
    return this.url(`/${owner}/${enc(scope.id)}/api-keys${suffix}`);
  }

  apiKeys(scope: KeyScope): Observable<ApiKey[]> {
    return this.http.get<ApiKey[]>(this.keysPath(scope));
  }

  createApiKey(scope: KeyScope, body: CreateApiKey): Observable<ApiKeyCreated> {
    return this.http.post<ApiKeyCreated>(this.keysPath(scope), body, { context: silent() });
  }

  revokeApiKey(scope: KeyScope, keyId: UUID): Observable<void> {
    return this.http.delete<void>(this.keysPath(scope, `/${enc(keyId)}`));
  }

  permissions(projectId: UUID): Observable<ProjectPermission[]> {
    return this.http.get<ProjectPermission[]>(this.url(`/projects/${enc(projectId)}/permissions`));
  }

  grantPermission(projectId: UUID, userId: UUID, role: ProjectRole): Observable<ProjectPermission> {
    return this.http.put<ProjectPermission>(
      this.url(`/projects/${enc(projectId)}/permissions/${enc(userId)}`),
      { role },
      { context: silent() },
    );
  }

  revokePermission(projectId: UUID, userId: UUID): Observable<void> {
    return this.http.delete<void>(
      this.url(`/projects/${enc(projectId)}/permissions/${enc(userId)}`),
    );
  }

  repository(projectId: UUID): Observable<RepositoryLink> {
    return this.http.get<RepositoryLink>(this.url(`/projects/${enc(projectId)}/repository`), {
      context: silent(),
    });
  }

  linkRepository(
    projectId: UUID,
    body: { repository: string; branch: string; directory?: string; credentialId: UUID },
  ): Observable<RepositoryLink> {
    return this.http.put<RepositoryLink>(this.url(`/projects/${enc(projectId)}/repository`), body, {
      context: silent(),
    });
  }

  unlinkRepository(projectId: UUID): Observable<void> {
    return this.http.delete<void>(this.url(`/projects/${enc(projectId)}/repository`));
  }

  auditLogs(query: AuditQuery = {}): Observable<Page<AuditEvent>> {
    return this.http.get<Page<AuditEvent>>(this.url('/audit-logs'), {
      params: toParams({
        organizationId: query.organizationId,
        projectId: query.projectId,
        action: query.action,
        actorId: query.actorId,
        page: query.page ?? 0,
        size: query.size ?? 20,
      }),
    });
  }
}
