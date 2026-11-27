import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { Observable } from 'rxjs';
import type { ToolSpec } from '../models/manifest';
import { AccessApi } from './access.api';
import { API_BASE_URL, toParams } from './api-base';
import { DeploymentsApi } from './deployments.api';
import { SILENT_ERRORS, SKIP_AUTH } from './http-context';
import { MonitoringApi } from './monitoring.api';
import { PlaygroundApi } from './playground.api';
import { ProjectsApi } from './projects.api';
import { ToolsApi } from './tools.api';
import { VersionsApi } from './versions.api';
import { AuthApi } from './auth.api';

describe('Management API services', () => {
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api/v1' },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  function call(request: Observable<unknown>): TestRequest {
    request.subscribe();
    const [req] = httpMock.match(() => true);
    expect(req).toBeDefined();
    req.flush(null);
    return req;
  }

  it('lists projects with defaults and drops empty filters', () => {
    const req = call(
      TestBed.inject(ProjectsApi).list({
        q: '  bikes ',
        status: undefined,
        organizationId: 'org-1',
      }),
    );
    expect(req.request.method).toBe('GET');
    expect(req.request.url).toBe('/api/v1/projects');
    expect(req.request.params.toString()).toBe('organizationId=org-1&q=bikes&page=0&size=20');
  });

  it('encodes ids in paths and sends optimistic-lock settings', () => {
    const req = call(
      TestBed.inject(ProjectsApi).updateSettings(
        'p/1',
        { transport: 'streamable-http' } as never,
        7,
      ),
    );
    expect(req.request.method).toBe('PUT');
    expect(req.request.url).toBe('/api/v1/projects/p%2F1/settings');
    expect(req.request.body).toEqual({
      settings: { transport: 'streamable-http' },
      expectedVersion: 7,
    });
    expect(req.request.context.get(SILENT_ERRORS)).toBe(true);
  });

  it('never sends the approval block when saving a tool', () => {
    const spec = {
      name: 'list_bikes',
      description: 'Lists bikes',
      approval: { status: 'APPROVED' },
    } as unknown as ToolSpec;
    const req = call(TestBed.inject(ToolsApi).update('p-1', 't-1', spec, '  tightened schema  '));
    expect(req.request.method).toBe('PUT');
    expect(req.request.url).toBe('/api/v1/projects/p-1/tools/t-1');
    expect(req.request.body).toEqual({
      name: 'list_bikes',
      description: 'Lists bikes',
      changeNote: 'tightened schema',
    });
  });

  it('runs tool tests with arguments and environment', () => {
    const req = call(TestBed.inject(ToolsApi).test('p-1', 't-1', { id: 42 }, 'staging'));
    expect(req.request.url).toBe('/api/v1/projects/p-1/tools/t-1/test');
    expect(req.request.body).toEqual({ arguments: { id: 42 }, environment: 'staging' });
  });

  it('polls the playground trace incrementally and quietly', () => {
    const req = call(TestBed.inject(PlaygroundApi).trace('s-1', 41));
    expect(req.request.url).toBe('/api/v1/playground/sessions/s-1/trace');
    expect(req.request.params.get('after')).toBe('41');
    expect(req.request.context.get(SILENT_ERRORS)).toBe(true);
  });

  it('calls playground tools with MCP-shaped arguments', () => {
    const req = call(TestBed.inject(PlaygroundApi).callTool('s-1', 'get_bike', { bikeId: 'b-7' }));
    expect(req.request.method).toBe('POST');
    expect(req.request.url).toBe('/api/v1/playground/sessions/s-1/tools/call');
    expect(req.request.body).toEqual({ name: 'get_bike', arguments: { bikeId: 'b-7' } });
  });

  it('creates deployments for a version and polls them quietly on request', () => {
    const deployments = TestBed.inject(DeploymentsApi);
    const create = call(
      deployments.create('p-1', { versionId: 'v-3', target: 'docker', environment: 'production' }),
    );
    expect(create.request.url).toBe('/api/v1/projects/p-1/deployments');
    expect(create.request.body).toEqual({
      versionId: 'v-3',
      target: 'docker',
      environment: 'production',
    });

    expect(call(deployments.get('p-1', 'd-1')).request.context.get(SILENT_ERRORS)).toBe(false);
    expect(call(deployments.get('p-1', 'd-1', true)).request.context.get(SILENT_ERRORS)).toBe(true);
  });

  it('filters deployments across projects', () => {
    const req = call(
      TestBed.inject(DeploymentsApi).list({ status: 'RUNNING', organizationId: 'org-1' }),
    );
    expect(req.request.url).toBe('/api/v1/deployments');
    expect(req.request.params.toString()).toBe(
      'organizationId=org-1&status=RUNNING&page=0&size=20',
    );
  });

  it('requests the version diff between two versions', () => {
    const req = call(TestBed.inject(VersionsApi).diff('p-1', 'v-1', 'v-2'));
    expect(req.request.url).toBe('/api/v1/projects/p-1/versions/v-1/diff/v-2');
  });

  it('queries monitoring and the execution log', () => {
    const monitoring = TestBed.inject(MonitoringApi);
    expect(call(monitoring.overview('7d', 'org-1')).request.params.toString()).toBe(
      'organizationId=org-1&range=7d',
    );
    const executions = call(
      monitoring.executions('p-1', { status: 'ERROR', target: ' get_bike ', page: 2 }),
    );
    expect(executions.request.url).toBe('/api/v1/projects/p-1/executions');
    expect(executions.request.params.toString()).toBe(
      'status=ERROR&target=get_bike&page=2&size=25',
    );
  });

  it('routes API keys to the project or organization they belong to', () => {
    const access = TestBed.inject(AccessApi);
    expect(call(access.apiKeys({ kind: 'project', id: 'p-1' })).request.url).toBe(
      '/api/v1/projects/p-1/api-keys',
    );
    const create = call(
      access.createApiKey(
        { kind: 'organization', id: 'org-1' },
        { name: 'CI', scopes: ['projects:read'], expiresInDays: 90 },
      ),
    );
    expect(create.request.url).toBe('/api/v1/organizations/org-1/api-keys');
    expect(create.request.body).toEqual({
      name: 'CI',
      scopes: ['projects:read'],
      expiresInDays: 90,
    });
    const revoke = call(access.revokeApiKey({ kind: 'project', id: 'p-1' }, 'k-9'));
    expect(revoke.request.method).toBe('DELETE');
    expect(revoke.request.url).toBe('/api/v1/projects/p-1/api-keys/k-9');
  });

  it('grants project roles with PUT on the member', () => {
    const req = call(TestBed.inject(AccessApi).grantPermission('p-1', 'u-2', 'OPERATOR'));
    expect(req.request.method).toBe('PUT');
    expect(req.request.url).toBe('/api/v1/projects/p-1/permissions/u-2');
    expect(req.request.body).toEqual({ role: 'OPERATOR' });
  });

  it('marks auth endpoints public so no token or refresh is attempted', () => {
    const req = call(TestBed.inject(AuthApi).refresh('rt-1'));
    expect(req.request.url).toBe('/api/v1/auth/refresh');
    expect(req.request.body).toEqual({ refreshToken: 'rt-1' });
    expect(req.request.context.get(SKIP_AUTH)).toBe(true);
    expect(req.request.context.get(SILENT_ERRORS)).toBe(true);
  });
});

describe('toParams', () => {
  it('drops empty values and repeats arrays', () => {
    expect(
      toParams({ a: '', b: null, c: undefined, d: 0, e: false, f: ['x', '', 'y'] }).toString(),
    ).toBe('d=0&e=false&f=x&f=y');
  });
});
