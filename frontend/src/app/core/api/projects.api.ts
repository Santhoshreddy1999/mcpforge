import { HttpResponse } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type {
  CreateProject,
  EnvRequirement,
  ManifestResponse,
  Page,
  ProjectDetail,
  ProjectQuery,
  ProjectSettings,
  ProjectSummary,
  UpdateProject,
  UUID,
  ValidationResult,
} from '../models/api';
import type { Manifest } from '../models/manifest';
import { ApiService, enc, toParams } from './api-base';
import { silent } from './http-context';

@Injectable({ providedIn: 'root' })
export class ProjectsApi extends ApiService {
  list(query: ProjectQuery = {}): Observable<Page<ProjectSummary>> {
    return this.http.get<Page<ProjectSummary>>(this.url('/projects'), {
      params: toParams({
        organizationId: query.organizationId,
        q: query.q?.trim(),
        status: query.status,
        language: query.language,
        page: query.page ?? 0,
        size: query.size ?? 20,
        sort: query.sort,
      }),
    });
  }

  create(body: CreateProject): Observable<ProjectDetail> {
    return this.http.post<ProjectDetail>(this.url('/projects'), body, { context: silent() });
  }

  get(id: UUID): Observable<ProjectDetail> {
    return this.http.get<ProjectDetail>(this.url(`/projects/${enc(id)}`));
  }

  update(id: UUID, body: UpdateProject): Observable<ProjectDetail> {
    return this.http.patch<ProjectDetail>(this.url(`/projects/${enc(id)}`), body, {
      context: silent(),
    });
  }

  updateSettings(
    id: UUID,
    settings: ProjectSettings,
    expectedVersion?: number,
  ): Observable<ProjectDetail> {
    return this.http.put<ProjectDetail>(
      this.url(`/projects/${enc(id)}/settings`),
      { settings, expectedVersion },
      { context: silent() },
    );
  }

  delete(id: UUID): Observable<void> {
    return this.http.delete<void>(this.url(`/projects/${enc(id)}`));
  }

  clone(id: UUID, name: string): Observable<ProjectDetail> {
    return this.http.post<ProjectDetail>(
      this.url(`/projects/${enc(id)}/clone`),
      { name },
      { context: silent() },
    );
  }

  export(id: UUID, format: 'json' | 'yaml'): Observable<HttpResponse<Blob>> {
    return this.http.get(this.url(`/projects/${enc(id)}/export`), {
      params: toParams({ format }),
      responseType: 'blob',
      observe: 'response',
    });
  }

  import(body: {
    manifest: Manifest | string;
    organizationId?: UUID;
    name?: string;
  }): Observable<ProjectDetail> {
    return this.http.post<ProjectDetail>(this.url('/projects/import'), body, { context: silent() });
  }

  getManifest(id: UUID): Observable<ManifestResponse> {
    return this.http.get<ManifestResponse>(this.url(`/projects/${enc(id)}/manifest`));
  }

  putManifest(id: UUID, manifest: Manifest, expectedVersion?: number): Observable<ProjectDetail> {
    return this.http.put<ProjectDetail>(
      this.url(`/projects/${enc(id)}/manifest`),
      { manifest, expectedVersion },
      { context: silent() },
    );
  }

  validate(id: UUID, manifest?: Manifest): Observable<ValidationResult> {
    return this.http.post<ValidationResult>(
      this.url(`/projects/${enc(id)}/validate`),
      manifest ? { manifest } : {},
      { context: silent() },
    );
  }

  envRequirements(id: UUID, environment?: string): Observable<EnvRequirement[]> {
    return this.http.get<EnvRequirement[]>(this.url(`/projects/${enc(id)}/env-requirements`), {
      params: toParams({ environment }),
    });
  }
}
