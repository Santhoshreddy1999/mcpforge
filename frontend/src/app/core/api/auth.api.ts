import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type { AuthResponse, MeResponse, RegisterRequest } from '../models/api';
import { ApiService } from './api-base';
import { publicEndpoint } from './http-context';

@Injectable({ providedIn: 'root' })
export class AuthApi extends ApiService {
  register(body: RegisterRequest): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(this.url('/auth/register'), body, {
      context: publicEndpoint(),
    });
  }

  login(email: string, password: string): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(
      this.url('/auth/login'),
      { email, password },
      { context: publicEndpoint() },
    );
  }

  refresh(refreshToken: string): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(
      this.url('/auth/refresh'),
      { refreshToken },
      { context: publicEndpoint() },
    );
  }

  logout(refreshToken: string): Observable<void> {
    return this.http.post<void>(
      this.url('/auth/logout'),
      { refreshToken },
      { context: publicEndpoint() },
    );
  }

  me(): Observable<MeResponse> {
    return this.http.get<MeResponse>(this.url('/auth/me'));
  }
}
