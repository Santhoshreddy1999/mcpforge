import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type { TemplateDetail, TemplateSummary } from '../models/api';
import { ApiService, enc } from './api-base';

@Injectable({ providedIn: 'root' })
export class TemplatesApi extends ApiService {
  list(): Observable<TemplateSummary[]> {
    return this.http.get<TemplateSummary[]>(this.url('/templates'));
  }

  get(templateId: string): Observable<TemplateDetail> {
    return this.http.get<TemplateDetail>(this.url(`/templates/${enc(templateId)}`));
  }
}
