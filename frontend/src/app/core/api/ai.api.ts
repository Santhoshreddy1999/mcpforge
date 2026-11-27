import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type {
  AiAssistRequest,
  AiAssistResponse,
  AiGeneration,
  AiProvider,
  AiSpecRequest,
  AiSpecResponse,
  Page,
  UUID,
} from '../models/api';
import { ApiService, toParams } from './api-base';
import { silent } from './http-context';

@Injectable({ providedIn: 'root' })
export class AiApi extends ApiService {
  providers(): Observable<AiProvider[]> {
    return this.http.get<AiProvider[]>(this.url('/ai/providers'));
  }

  spec(body: AiSpecRequest): Observable<AiSpecResponse> {
    return this.http.post<AiSpecResponse>(this.url('/ai/spec'), body, { context: silent() });
  }

  assist(body: AiAssistRequest): Observable<AiAssistResponse> {
    return this.http.post<AiAssistResponse>(this.url('/ai/assist'), body, { context: silent() });
  }

  history(
    query: { projectId?: UUID; page?: number; size?: number } = {},
  ): Observable<Page<AiGeneration>> {
    return this.http.get<Page<AiGeneration>>(this.url('/ai/history'), {
      params: toParams({
        projectId: query.projectId,
        page: query.page ?? 0,
        size: query.size ?? 20,
      }),
    });
  }
}
