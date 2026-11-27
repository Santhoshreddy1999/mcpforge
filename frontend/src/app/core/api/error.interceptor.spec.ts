import {
  HttpClient,
  HttpErrorResponse,
  HttpHeaders,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { ToastService } from '../notify/toast.service';
import { ApiError } from './api-error';
import { errorInterceptor } from './error.interceptor';
import { silent } from './http-context';

describe('errorInterceptor', () => {
  let http: HttpClient;
  let httpMock: HttpTestingController;
  let toast: ToastService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([errorInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    httpMock = TestBed.inject(HttpTestingController);
    toast = TestBed.inject(ToastService);
  });

  afterEach(() => httpMock.verify());

  async function failure(request: Promise<unknown>): Promise<ApiError> {
    try {
      await request;
    } catch (e) {
      return e as ApiError;
    }
    throw new Error('expected the request to fail');
  }

  it('maps a problem document to ApiError and keeps failed reads quiet', async () => {
    const pending = failure(firstValueFrom(http.get('/api/v1/projects/p-1')));
    httpMock.expectOne('/api/v1/projects/p-1').flush(
      {
        type: 'about:blank',
        title: 'Project not found',
        status: 404,
        code: 'not_found',
        detail: 'No project with id p-1',
      },
      {
        status: 404,
        statusText: 'Not Found',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );

    const error = await pending;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(404);
    expect(error.code).toBe('not_found');
    expect(error.title).toBe('Project not found');
    expect(error.detail).toBe('No project with id p-1');
    expect(toast.toasts()).toHaveLength(0);
  });

  it('toasts failed mutations once, including field errors', async () => {
    const pending = failure(firstValueFrom(http.post('/api/v1/projects', { name: '' })));
    httpMock.expectOne('/api/v1/projects').flush(
      {
        title: 'Validation failed',
        status: 422,
        code: 'validation_failed',
        errors: [{ field: 'name', message: 'must not be blank' }],
      },
      { status: 422, statusText: 'Unprocessable Entity' },
    );

    const error = await pending;
    expect(error.fieldError('name')).toBe('must not be blank');
    expect(error.notified).toBe(true);
    expect(toast.toasts()).toHaveLength(1);
    expect(toast.toasts()[0]).toMatchObject({
      kind: 'error',
      title: 'Validation failed',
      message: 'name: must not be blank',
    });

    toast.apiError(error);
    expect(toast.toasts()).toHaveLength(1);
  });

  it('respects the silent context for callers that render errors inline', async () => {
    const pending = failure(
      firstValueFrom(http.post('/api/v1/projects', {}, { context: silent() })),
    );
    httpMock
      .expectOne('/api/v1/projects')
      .flush({ title: 'Conflict', code: 'slug_taken' }, { status: 409, statusText: 'Conflict' });

    const error = await pending;
    expect(error.code).toBe('slug_taken');
    expect(error.notified).toBe(false);
    expect(toast.toasts()).toHaveLength(0);
  });

  it('reports outages and rate limits even for reads, with Retry-After', async () => {
    const pending = failure(firstValueFrom(http.get('/api/v1/ai/history')));
    httpMock.expectOne('/api/v1/ai/history').flush(
      { title: 'Too many requests', code: 'rate_limited', status: 429 },
      {
        status: 429,
        statusText: 'Too Many Requests',
        headers: new HttpHeaders({ 'Retry-After': '12' }),
      },
    );

    const error = await pending;
    expect(error.retryAfterSeconds).toBe(12);
    expect(toast.toasts()[0].message).toContain('Try again in 12s.');
  });

  it('describes network failures without a response body', async () => {
    const pending = failure(firstValueFrom(http.get('/api/v1/dashboard')));
    httpMock
      .expectOne('/api/v1/dashboard')
      .error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });

    const error = await pending;
    expect(error.isNetworkError).toBe(true);
    expect(error.code).toBe('network_error');
    expect(error.detail).toMatch(/could not be reached/);
    expect(toast.toasts()[0].kind).toBe('error');
  });

  it('never toasts 401 — the auth interceptor owns that', async () => {
    const pending = failure(firstValueFrom(http.post('/api/v1/projects', {})));
    httpMock.expectOne('/api/v1/projects').flush(null, { status: 401, statusText: 'Unauthorized' });

    expect((await pending).status).toBe(401);
    expect(toast.toasts()).toHaveLength(0);
  });

  it('parses problem documents delivered as Blobs (file downloads)', async () => {
    const pending = failure(
      firstValueFrom(
        http.get('/api/v1/projects/p-1/versions/v-1/download', { responseType: 'blob' }),
      ),
    );
    const body = new Blob(
      [
        JSON.stringify({
          title: 'Artifact missing',
          code: 'artifact_not_ready',
          detail: 'Generate the version first',
        }),
      ],
      {
        type: 'application/problem+json',
      },
    );
    httpMock
      .expectOne('/api/v1/projects/p-1/versions/v-1/download')
      .flush(body, { status: 409, statusText: 'Conflict' });

    const error = await pending;
    expect(error.code).toBe('artifact_not_ready');
    expect(error.detail).toBe('Generate the version first');
  });

  it('gives server errors without a body a default title and code', async () => {
    const pending = failure(firstValueFrom(http.get('/api/v1/x')));
    httpMock.expectOne('/api/v1/x').flush(null, { status: 500, statusText: 'Server Error' });

    const error = await pending;
    expect(error.status).toBe(500);
    expect(error.title).toBe('Server error');
    expect(error.code).toBe('server_error');
  });
});

describe('ApiError', () => {
  it('matches field errors by exact path or last segment', () => {
    const error = ApiError.fromHttpError(
      new HttpErrorResponse({
        status: 422,
        error: {
          title: 'Invalid tool',
          code: 'validation_failed',
          errors: [
            { field: 'tools[0].name', message: 'must be snake_case' },
            { field: 'description', message: 'is required' },
          ],
        },
      }),
    );
    expect(error.fieldError('name')).toBe('must be snake_case');
    expect(error.fieldError('tools[0].name')).toBe('must be snake_case');
    expect(error.fieldError('description')).toBe('is required');
    expect(error.fieldError('title')).toBeUndefined();
  });

  it('falls back to status-based titles and codes for non-problem bodies', () => {
    const html = ApiError.fromHttpError(
      new HttpErrorResponse({ status: 502, error: '<html>Bad gateway</html>' }),
    );
    expect(html.title).toBe('Service unavailable');
    expect(html.code).toBe('server_error');
    expect(html.detail).toBeUndefined();

    const text = ApiError.fromHttpError(
      new HttpErrorResponse({ status: 403, error: 'API keys cannot approve' }),
    );
    expect(text.title).toBe('Permission denied');
    expect(text.code).toBe('forbidden');
    expect(text.detail).toBe('API keys cannot approve');
  });

  it('keeps problem extensions such as missing credentials', () => {
    const error = ApiError.fromHttpError(
      new HttpErrorResponse({
        status: 422,
        error: {
          title: 'Missing credentials',
          code: 'missing_credentials',
          missing: ['BIKE_API_TOKEN'],
        },
      }),
    );
    expect(error.problem.missing).toEqual(['BIKE_API_TOKEN']);
    expect(error.status).toBe(422);
  });

  it('wraps unexpected client-side errors', () => {
    const error = ApiError.from(new Error('boom'));
    expect(error.status).toBe(-1);
    expect(error.code).toBe('client_error');
    expect(error.detail).toBe('boom');
    expect(ApiError.from(error)).toBe(error);
  });

  it('ignores invalid Retry-After values', () => {
    const error = ApiError.fromHttpError(
      new HttpErrorResponse({
        status: 429,
        headers: new HttpHeaders({ 'Retry-After': 'soon' }),
        error: { title: 'Slow down', code: 'rate_limited' },
      }),
    );
    expect(error.retryAfterSeconds).toBeNull();
  });
});
