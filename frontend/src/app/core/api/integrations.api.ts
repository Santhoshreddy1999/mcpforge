import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type {
  ApplyImportRequest,
  ApplyImportResponse,
  ConnectionTestResult,
  ImportPreview,
  Integration,
  IntrospectionResult,
  OpenApiImportRequest,
  UUID,
} from '../models/api';
import type { IntegrationSpec } from '../models/manifest';
import { ApiService, enc } from './api-base';
import { silent } from './http-context';

@Injectable({ providedIn: 'root' })
export class IntegrationsApi extends ApiService {
  private path(projectId: UUID, suffix = ''): string {
    return this.url(`/projects/${enc(projectId)}/integrations${suffix}`);
  }

  list(projectId: UUID): Observable<Integration[]> {
    return this.http.get<Integration[]>(this.path(projectId));
  }

  create(projectId: UUID, spec: IntegrationSpec): Observable<Integration> {
    return this.http.post<Integration>(this.path(projectId), spec, { context: silent() });
  }

  get(projectId: UUID, integrationId: UUID): Observable<Integration> {
    return this.http.get<Integration>(this.path(projectId, `/${enc(integrationId)}`));
  }

  update(projectId: UUID, integrationId: UUID, spec: IntegrationSpec): Observable<Integration> {
    return this.http.put<Integration>(this.path(projectId, `/${enc(integrationId)}`), spec, {
      context: silent(),
    });
  }

  delete(projectId: UUID, integrationId: UUID): Observable<void> {
    return this.http.delete<void>(this.path(projectId, `/${enc(integrationId)}`), {
      context: silent(),
    });
  }

  test(
    projectId: UUID,
    integrationId: UUID,
    environment?: string,
  ): Observable<ConnectionTestResult> {
    return this.http.post<ConnectionTestResult>(
      this.path(projectId, `/${enc(integrationId)}/test`),
      { environment },
      { context: silent() },
    );
  }

  introspect(
    projectId: UUID,
    integrationId: UUID,
    body: { environment?: string; schema?: string } = {},
  ): Observable<IntrospectionResult> {
    return this.http.post<IntrospectionResult>(
      this.path(projectId, `/${enc(integrationId)}/introspect`),
      body,
      { context: silent() },
    );
  }

  importOpenApi(projectId: UUID, body: OpenApiImportRequest): Observable<ImportPreview> {
    return this.http.post<ImportPreview>(
      this.url(`/projects/${enc(projectId)}/import/openapi`),
      body,
      { context: silent() },
    );
  }

  applyImport(projectId: UUID, body: ApplyImportRequest): Observable<ApplyImportResponse> {
    return this.http.post<ApplyImportResponse>(
      this.url(`/projects/${enc(projectId)}/import/apply`),
      body,
      { context: silent() },
    );
  }
}
