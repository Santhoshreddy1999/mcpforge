import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { API_BASE_URL } from '../api/api-base';
import { ApiError } from '../api/api-error';
import { errorInterceptor } from '../api/error.interceptor';
import type { AuthResponse } from '../models/api';
import { ToastService } from '../notify/toast.service';
import { authInterceptor } from './auth.interceptor';
import { SessionService } from './session.service';
import { TOKEN_STORAGE, type TokenStorage } from './token-storage';

class MemoryTokenStorage implements TokenStorage {
  token: string | null = null;
  getRefreshToken(): string | null {
    return this.token;
  }
  setRefreshToken(token: string): void {
    this.token = token;
  }
  clear(): void {
    this.token = null;
  }
}

function auth(n: number, expiresIn = 900): AuthResponse {
  return {
    accessToken: `access-${n}`,
    refreshToken: `refresh-${n}`,
    tokenType: 'Bearer',
    expiresIn,
    user: {
      id: 'u-1',
      email: 'ada@example.com',
      displayName: 'Ada Lovelace',
      createdAt: '2026-11-01T10:00:00Z',
    },
    memberships: [],
  };
}

describe('authInterceptor', () => {
  let http: HttpClient;
  let httpMock: HttpTestingController;
  let session: SessionService;
  let storage: MemoryTokenStorage;

  beforeEach(() => {
    storage = new MemoryTokenStorage();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([errorInterceptor, authInterceptor])),
        provideHttpClientTesting(),
        { provide: TOKEN_STORAGE, useValue: storage },
        { provide: API_BASE_URL, useValue: '/api/v1' },
      ],
    });
    http = TestBed.inject(HttpClient);
    httpMock = TestBed.inject(HttpTestingController);
    session = TestBed.inject(SessionService);
  });

  afterEach(() => {
    httpMock.verify();
    vi.restoreAllMocks();
  });

  function signIn(): void {
    session.login('ada@example.com', 'correct horse battery').subscribe();
    httpMock.expectOne('/api/v1/auth/login').flush(auth(1));
  }

  it('attaches the in-memory access token to API calls only', () => {
    signIn();

    http.get('/api/v1/projects').subscribe();
    http.get('https://status.example.com/health').subscribe();

    expect(httpMock.expectOne('/api/v1/projects').request.headers.get('Authorization')).toBe(
      'Bearer access-1',
    );
    expect(
      httpMock.expectOne('https://status.example.com/health').request.headers.has('Authorization'),
    ).toBe(false);
  });

  it('never sends the access token to public auth endpoints', () => {
    signIn();

    session.login('ada@example.com', 'correct horse battery').subscribe();

    const login = httpMock.expectOne('/api/v1/auth/login');
    expect(login.request.headers.has('Authorization')).toBe(false);
    login.flush(auth(2));
  });

  it('refreshes once on 401 and retries the request with the new token', () => {
    signIn();
    let result: unknown;

    http.get('/api/v1/projects').subscribe((body) => (result = body));
    httpMock.expectOne('/api/v1/projects').flush(null, { status: 401, statusText: 'Unauthorized' });

    const refresh = httpMock.expectOne('/api/v1/auth/refresh');
    expect(refresh.request.body).toEqual({ refreshToken: 'refresh-1' });
    refresh.flush(auth(2));

    const retry = httpMock.expectOne('/api/v1/projects');
    expect(retry.request.headers.get('Authorization')).toBe('Bearer access-2');
    retry.flush({ content: [] });

    expect(result).toEqual({ content: [] });
    expect(storage.token).toBe('refresh-2');
  });

  it('shares a single refresh between concurrent 401 responses', () => {
    signIn();
    const results: unknown[] = [];

    http.get('/api/v1/projects').subscribe((b) => results.push(b));
    http.get('/api/v1/dashboard').subscribe((b) => results.push(b));
    http.get('/api/v1/auth/me').subscribe((b) => results.push(b));
    for (const req of httpMock.match(() => true))
      req.flush(null, { status: 401, statusText: 'Unauthorized' });

    const refreshes = httpMock.match('/api/v1/auth/refresh');
    expect(refreshes).toHaveLength(1);
    refreshes[0].flush(auth(2));

    const retries = httpMock.match(() => true);
    expect(retries.map((r) => r.request.url).sort()).toEqual([
      '/api/v1/auth/me',
      '/api/v1/dashboard',
      '/api/v1/projects',
    ]);
    for (const req of retries) {
      expect(req.request.headers.get('Authorization')).toBe('Bearer access-2');
      req.flush({ ok: true });
    }
    expect(results).toHaveLength(3);
  });

  it('retries only once: a second 401 is surfaced instead of looping', () => {
    signIn();
    let error: unknown;

    http.get('/api/v1/projects').subscribe({ error: (e: unknown) => (error = e) });
    httpMock.expectOne('/api/v1/projects').flush(null, { status: 401, statusText: 'Unauthorized' });
    httpMock.expectOne('/api/v1/auth/refresh').flush(auth(2));
    httpMock
      .expectOne('/api/v1/projects')
      .flush(
        { code: 'unauthenticated', title: 'Not signed in' },
        { status: 401, statusText: 'Unauthorized' },
      );

    httpMock.expectNone('/api/v1/auth/refresh');
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(401);
  });

  it('ends the session when the refresh token is rejected', () => {
    signIn();
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const warning = vi.spyOn(TestBed.inject(ToastService), 'warning');
    let error: unknown;

    http.get('/api/v1/projects').subscribe({ error: (e: unknown) => (error = e) });
    httpMock.expectOne('/api/v1/projects').flush(null, { status: 401, statusText: 'Unauthorized' });
    httpMock
      .expectOne('/api/v1/auth/refresh')
      .flush(
        { code: 'invalid_refresh_token', title: 'Refresh token revoked' },
        { status: 401, statusText: 'Unauthorized' },
      );

    expect((error as ApiError).status).toBe(401);
    expect(session.isAuthenticated()).toBe(false);
    expect(session.getAccessToken()).toBeNull();
    expect(storage.token).toBeNull();
    expect(warning).toHaveBeenCalledWith('Session expired', expect.any(String));
    expect(navigate).toHaveBeenCalledWith(
      ['/login'],
      expect.objectContaining({ queryParams: { returnUrl: '/' } }),
    );
  });

  it('keeps the session when the refresh fails because the backend is unreachable', () => {
    signIn();
    let error: unknown;

    http.get('/api/v1/projects').subscribe({ error: (e: unknown) => (error = e) });
    httpMock.expectOne('/api/v1/projects').flush(null, { status: 401, statusText: 'Unauthorized' });
    httpMock
      .expectOne('/api/v1/auth/refresh')
      .error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });

    expect((error as ApiError).isNetworkError).toBe(true);
    expect(session.isAuthenticated()).toBe(true);
    expect(storage.token).toBe('refresh-1');
  });

  it('refreshes before the first call after a reload (refresh token but no access token)', () => {
    storage.token = 'refresh-0';

    http.get('/api/v1/projects').subscribe();

    httpMock.expectNone('/api/v1/projects');
    httpMock.expectOne('/api/v1/auth/refresh').flush(auth(1));
    expect(httpMock.expectOne('/api/v1/projects').request.headers.get('Authorization')).toBe(
      'Bearer access-1',
    );
  });

  it('refreshes proactively when the access token is about to expire', () => {
    const start = Date.parse('2026-11-27T12:00:00Z');
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    signIn();

    now.mockReturnValue(start + 890_000);
    http.get('/api/v1/projects').subscribe();

    httpMock.expectOne('/api/v1/auth/refresh').flush(auth(2));
    expect(httpMock.expectOne('/api/v1/projects').request.headers.get('Authorization')).toBe(
      'Bearer access-2',
    );
  });

  it('sends requests without a token when signed out and nothing can be refreshed', () => {
    http.get('/api/v1/system/info').subscribe();

    expect(httpMock.expectOne('/api/v1/system/info').request.headers.has('Authorization')).toBe(
      false,
    );
  });
});
