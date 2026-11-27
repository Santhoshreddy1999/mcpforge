import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type {
  ExecutionLog,
  ExecutionQuery,
  MonitoringOverview,
  Page,
  ProjectMonitoring,
  Range,
  UUID,
} from '../models/api';
import { ApiService, enc, toParams } from './api-base';

@Injectable({ providedIn: 'root' })
export class MonitoringApi extends ApiService {
  overview(range: Range, organizationId?: UUID | null): Observable<MonitoringOverview> {
    return this.http.get<MonitoringOverview>(this.url('/monitoring/overview'), {
      params: toParams({ organizationId, range }),
    });
  }

  project(projectId: UUID, range: Range): Observable<ProjectMonitoring> {
    return this.http.get<ProjectMonitoring>(this.url(`/projects/${enc(projectId)}/monitoring`), {
      params: toParams({ range }),
    });
  }

  executions(projectId: UUID, query: ExecutionQuery = {}): Observable<Page<ExecutionLog>> {
    return this.http.get<Page<ExecutionLog>>(this.url(`/projects/${enc(projectId)}/executions`), {
      params: toParams({
        status: query.status,
        target: query.target?.trim(),
        source: query.source,
        page: query.page ?? 0,
        size: query.size ?? 25,
        sort: query.sort,
      }),
    });
  }
}
