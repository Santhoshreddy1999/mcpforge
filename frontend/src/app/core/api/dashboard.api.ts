import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type { DashboardResponse, UUID } from '../models/api';
import { ApiService, toParams } from './api-base';

@Injectable({ providedIn: 'root' })
export class DashboardApi extends ApiService {
  get(organizationId?: UUID | null): Observable<DashboardResponse> {
    return this.http.get<DashboardResponse>(this.url('/dashboard'), {
      params: toParams({ organizationId }),
    });
  }
}
