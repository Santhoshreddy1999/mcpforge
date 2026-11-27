import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type {
  CreateCredential,
  Credential,
  ProjectEnvironment,
  RotateCredential,
  UUID,
} from '../models/api';
import { ApiService, enc } from './api-base';
import { silent } from './http-context';

@Injectable({ providedIn: 'root' })
export class CredentialsApi extends ApiService {
  list(projectId: UUID): Observable<Credential[]> {
    return this.http.get<Credential[]>(this.url(`/projects/${enc(projectId)}/credentials`));
  }

  create(projectId: UUID, body: CreateCredential): Observable<Credential> {
    return this.http.post<Credential>(this.url(`/projects/${enc(projectId)}/credentials`), body, {
      context: silent(),
    });
  }

  rotate(projectId: UUID, credentialId: UUID, body: RotateCredential): Observable<Credential> {
    return this.http.put<Credential>(
      this.url(`/projects/${enc(projectId)}/credentials/${enc(credentialId)}`),
      body,
      { context: silent() },
    );
  }

  delete(projectId: UUID, credentialId: UUID): Observable<void> {
    return this.http.delete<void>(
      this.url(`/projects/${enc(projectId)}/credentials/${enc(credentialId)}`),
    );
  }

  environments(projectId: UUID): Observable<ProjectEnvironment[]> {
    return this.http.get<ProjectEnvironment[]>(
      this.url(`/projects/${enc(projectId)}/environments`),
    );
  }

  saveEnvironment(
    projectId: UUID,
    name: string,
    variables: Record<string, string>,
  ): Observable<ProjectEnvironment> {
    return this.http.put<ProjectEnvironment>(
      this.url(`/projects/${enc(projectId)}/environments/${enc(name)}`),
      { variables },
      { context: silent() },
    );
  }

  deleteEnvironment(projectId: UUID, name: string): Observable<void> {
    return this.http.delete<void>(
      this.url(`/projects/${enc(projectId)}/environments/${enc(name)}`),
    );
  }
}
