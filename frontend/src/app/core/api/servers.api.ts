import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type { ClientConfig, LogLine, McpServer, UUID } from '../models/api';
import { ApiService, enc, toParams } from './api-base';
import { silent } from './http-context';

@Injectable({ providedIn: 'root' })
export class ServersApi extends ApiService {
  private path(projectId: UUID, suffix = ''): string {
    return this.url(`/projects/${enc(projectId)}/servers${suffix}`);
  }

  list(projectId: UUID): Observable<McpServer[]> {
    return this.http.get<McpServer[]>(this.path(projectId));
  }

  start(
    projectId: UUID,
    body: { environment?: string; versionId?: UUID } = {},
  ): Observable<McpServer> {
    return this.http.post<McpServer>(this.path(projectId, '/start'), body, { context: silent() });
  }

  get(projectId: UUID, serverId: UUID): Observable<McpServer> {
    return this.http.get<McpServer>(this.path(projectId, `/${enc(serverId)}`), {
      context: silent(),
    });
  }

  stop(projectId: UUID, serverId: UUID): Observable<McpServer> {
    return this.http.post<McpServer>(this.path(projectId, `/${enc(serverId)}/stop`), {});
  }

  restart(projectId: UUID, serverId: UUID): Observable<McpServer> {
    return this.http.post<McpServer>(
      this.path(projectId, `/${enc(serverId)}/restart`),
      {},
      { context: silent() },
    );
  }

  logs(projectId: UUID, serverId: UUID, tail = 500): Observable<{ lines: LogLine[] }> {
    return this.http.get<{ lines: LogLine[] }>(this.path(projectId, `/${enc(serverId)}/logs`), {
      params: toParams({ tail: Math.min(Math.max(tail, 1), 2000) }),
      context: silent(),
    });
  }

  clientConfigs(
    projectId: UUID,
    mode: 'remote' | 'local',
    serverId?: UUID,
  ): Observable<ClientConfig[]> {
    return this.http.get<ClientConfig[]>(this.url(`/projects/${enc(projectId)}/client-configs`), {
      params: toParams({ serverId, mode }),
    });
  }
}
