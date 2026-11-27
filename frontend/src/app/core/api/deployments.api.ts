import { HttpResponse } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type {
  CreateDeployment,
  Deployment,
  DeploymentDetail,
  DeploymentQuery,
  Page,
  UUID,
} from '../models/api';
import { ApiService, enc, toParams } from './api-base';
import { silent } from './http-context';

@Injectable({ providedIn: 'root' })
export class DeploymentsApi extends ApiService {
  listForProject(projectId: UUID): Observable<Deployment[]> {
    return this.http.get<Deployment[]>(this.url(`/projects/${enc(projectId)}/deployments`));
  }

  list(query: DeploymentQuery = {}): Observable<Page<Deployment>> {
    return this.http.get<Page<Deployment>>(this.url('/deployments'), {
      params: toParams({
        organizationId: query.organizationId,
        status: query.status,
        page: query.page ?? 0,
        size: query.size ?? 20,
      }),
    });
  }

  create(projectId: UUID, body: CreateDeployment): Observable<Deployment> {
    return this.http.post<Deployment>(this.url(`/projects/${enc(projectId)}/deployments`), body, {
      context: silent(),
    });
  }

  /** `quiet` suppresses error toasts, for background polling. */
  get(projectId: UUID, deploymentId: UUID, quiet = false): Observable<DeploymentDetail> {
    return this.http.get<DeploymentDetail>(
      this.url(`/projects/${enc(projectId)}/deployments/${enc(deploymentId)}`),
      quiet ? { context: silent() } : {},
    );
  }

  stop(projectId: UUID, deploymentId: UUID): Observable<Deployment> {
    return this.http.post<Deployment>(
      this.url(`/projects/${enc(projectId)}/deployments/${enc(deploymentId)}/stop`),
      {},
    );
  }

  artifacts(projectId: UUID, deploymentId: UUID): Observable<HttpResponse<Blob>> {
    return this.http.get(
      this.url(`/projects/${enc(projectId)}/deployments/${enc(deploymentId)}/artifacts`),
      {
        responseType: 'blob',
        observe: 'response',
      },
    );
  }
}
