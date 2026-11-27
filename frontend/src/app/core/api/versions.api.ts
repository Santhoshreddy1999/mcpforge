import { HttpResponse } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type {
  GeneratedFile,
  PreviewResult,
  ServerVersion,
  ServerVersionDetail,
  UUID,
  VersionDiff,
} from '../models/api';
import type { Manifest } from '../models/manifest';
import { ApiService, enc, toParams } from './api-base';
import { silent } from './http-context';

@Injectable({ providedIn: 'root' })
export class VersionsApi extends ApiService {
  private path(projectId: UUID, suffix = ''): string {
    return this.url(`/projects/${enc(projectId)}${suffix}`);
  }

  preview(projectId: UUID, manifest?: Manifest): Observable<PreviewResult> {
    return this.http.post<PreviewResult>(
      this.path(projectId, '/preview'),
      manifest ? { manifest } : {},
      { context: silent() },
    );
  }

  generate(
    projectId: UUID,
    body: { changelog?: string; semver?: string },
  ): Observable<ServerVersion> {
    return this.http.post<ServerVersion>(this.path(projectId, '/generate'), body, {
      context: silent(),
    });
  }

  list(projectId: UUID): Observable<ServerVersion[]> {
    return this.http.get<ServerVersion[]>(this.path(projectId, '/versions'));
  }

  get(projectId: UUID, versionId: UUID): Observable<ServerVersionDetail> {
    return this.http.get<ServerVersionDetail>(this.path(projectId, `/versions/${enc(versionId)}`));
  }

  fileContent(projectId: UUID, versionId: UUID, path: string): Observable<GeneratedFile> {
    return this.http.get<GeneratedFile>(
      this.path(projectId, `/versions/${enc(versionId)}/files/content`),
      {
        params: toParams({ path }),
        context: silent(),
      },
    );
  }

  download(projectId: UUID, versionId: UUID): Observable<HttpResponse<Blob>> {
    return this.http.get(this.path(projectId, `/versions/${enc(versionId)}/download`), {
      responseType: 'blob',
      observe: 'response',
    });
  }

  approve(projectId: UUID, versionId: UUID, note?: string): Observable<ServerVersion> {
    return this.http.post<ServerVersion>(
      this.path(projectId, `/versions/${enc(versionId)}/approve`),
      { note: note || undefined },
      { context: silent() },
    );
  }

  reject(projectId: UUID, versionId: UUID, note?: string): Observable<ServerVersion> {
    return this.http.post<ServerVersion>(
      this.path(projectId, `/versions/${enc(versionId)}/reject`),
      { note: note || undefined },
      { context: silent() },
    );
  }

  diff(projectId: UUID, a: UUID, b: UUID): Observable<VersionDiff> {
    return this.http.get<VersionDiff>(this.path(projectId, `/versions/${enc(a)}/diff/${enc(b)}`));
  }

  push(
    projectId: UUID,
    versionId: UUID,
    message?: string,
  ): Observable<{ commitSha: string; commitUrl: string }> {
    return this.http.post<{ commitSha: string; commitUrl: string }>(
      this.path(projectId, `/versions/${enc(versionId)}/push`),
      { message },
      { context: silent() },
    );
  }
}
