import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type { SystemHealth, SystemInfo } from '../models/api';
import { ApiService } from './api-base';
import { publicEndpoint } from './http-context';

@Injectable({ providedIn: 'root' })
export class SystemApi extends ApiService {
  health(): Observable<SystemHealth> {
    return this.http.get<SystemHealth>(this.url('/system/health'), { context: publicEndpoint() });
  }

  info(): Observable<SystemInfo> {
    return this.http.get<SystemInfo>(this.url('/system/info'));
  }
}
