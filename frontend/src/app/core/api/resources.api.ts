import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type { Prompt, Resource, UUID } from '../models/api';
import type { PromptSpec, ResourceSpec } from '../models/manifest';
import { ApiService, enc } from './api-base';
import { silent } from './http-context';

@Injectable({ providedIn: 'root' })
export class ResourcesApi extends ApiService {
  private path(projectId: UUID, suffix = ''): string {
    return this.url(`/projects/${enc(projectId)}/resources${suffix}`);
  }

  list(projectId: UUID): Observable<Resource[]> {
    return this.http.get<Resource[]>(this.path(projectId));
  }

  create(projectId: UUID, spec: ResourceSpec): Observable<Resource> {
    return this.http.post<Resource>(this.path(projectId), spec, { context: silent() });
  }

  get(projectId: UUID, resourceId: UUID): Observable<Resource> {
    return this.http.get<Resource>(this.path(projectId, `/${enc(resourceId)}`));
  }

  update(projectId: UUID, resourceId: UUID, spec: ResourceSpec): Observable<Resource> {
    return this.http.put<Resource>(this.path(projectId, `/${enc(resourceId)}`), spec, {
      context: silent(),
    });
  }

  setEnabled(projectId: UUID, resourceId: UUID, enabled: boolean): Observable<Resource> {
    return this.http.patch<Resource>(this.path(projectId, `/${enc(resourceId)}`), { enabled });
  }

  delete(projectId: UUID, resourceId: UUID): Observable<void> {
    return this.http.delete<void>(this.path(projectId, `/${enc(resourceId)}`));
  }
}

@Injectable({ providedIn: 'root' })
export class PromptsApi extends ApiService {
  private path(projectId: UUID, suffix = ''): string {
    return this.url(`/projects/${enc(projectId)}/prompts${suffix}`);
  }

  list(projectId: UUID): Observable<Prompt[]> {
    return this.http.get<Prompt[]>(this.path(projectId));
  }

  create(projectId: UUID, spec: PromptSpec): Observable<Prompt> {
    return this.http.post<Prompt>(this.path(projectId), spec, { context: silent() });
  }

  get(projectId: UUID, promptId: UUID): Observable<Prompt> {
    return this.http.get<Prompt>(this.path(projectId, `/${enc(promptId)}`));
  }

  update(projectId: UUID, promptId: UUID, spec: PromptSpec): Observable<Prompt> {
    return this.http.put<Prompt>(this.path(projectId, `/${enc(promptId)}`), spec, {
      context: silent(),
    });
  }

  setEnabled(projectId: UUID, promptId: UUID, enabled: boolean): Observable<Prompt> {
    return this.http.patch<Prompt>(this.path(projectId, `/${enc(promptId)}`), { enabled });
  }

  delete(projectId: UUID, promptId: UUID): Observable<void> {
    return this.http.delete<void>(this.path(projectId, `/${enc(promptId)}`));
  }
}
