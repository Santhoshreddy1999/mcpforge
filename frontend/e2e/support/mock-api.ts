import type { Page, Route } from '@playwright/test';
import type {
  CreateDeployment,
  CreateProject,
  DashboardResponse,
  Deployment,
  ExecutionResult,
  McpServer,
  Page as PageOf,
  ProjectDetail,
  ProjectEnvironment,
  ProjectSummary,
  ServerVersion,
  Tool,
  TraceEvent,
} from '../../src/app/core/models/api';
import type { ToolSpec } from '../../src/app/core/models/manifest';
import * as fx from '../fixtures/bike-manager';

export interface MockRequest {
  method: string;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  body: any;
  headers: Record<string, string>;
}

export interface MockReply {
  status?: number;
  json?: unknown;
  headers?: Record<string, string>;
}

export type Handler = (req: MockRequest) => MockReply | Promise<MockReply>;

export interface RecordedCall {
  method: string;
  path: string;
  query: string;
  body: any;
}

export interface MockState {
  projects: ProjectDetail[];
  tools: Map<string, Tool[]>;
  versions: Map<string, ServerVersion[]>;
  servers: Map<string, McpServer[]>;
  deployments: Deployment[];
  trace: TraceEvent[];
  tokenCounter: number;
}

export type Scenario = 'empty' | 'bike-manager';

export function createState(scenario: Scenario): MockState {
  const state: MockState = {
    projects: [],
    tools: new Map(),
    versions: new Map(),
    servers: new Map(),
    deployments: [],
    trace: [],
    tokenCounter: 0,
  };
  if (scenario === 'bike-manager') {
    state.projects.push(fx.bikeProject());
    state.tools.set(fx.PROJECT_ID, fx.bikeTools());
    state.versions.set(fx.PROJECT_ID, fx.bikeVersions());
    state.servers.set(fx.PROJECT_ID, [fx.bikeServer()]);
    state.deployments.push(fx.bikeDeployment());
  }
  return state;
}

export function problem(
  status: number,
  code: string,
  title: string,
  detail?: string,
  extra: Record<string, unknown> = {},
): MockReply {
  return {
    status,
    headers: { 'content-type': 'application/problem+json' },
    json: {
      type: `https://mcpforge.dev/problems/${code.replace(/_/g, '-')}`,
      title,
      status,
      detail,
      code,
      ...extra,
    },
  };
}

const ok = (json: unknown, status = 200): MockReply => ({ status, json });
const noContent = (): MockReply => ({ status: 204 });

function paginate<T>(items: T[], query: URLSearchParams): PageOf<T> {
  const page = Number(query.get('page') ?? 0);
  const size = Number(query.get('size') ?? 20);
  return {
    items: items.slice(page * size, page * size + size),
    page,
    size,
    totalItems: items.length,
    totalPages: Math.max(1, Math.ceil(items.length / size)),
  };
}

function summary(p: ProjectDetail): ProjectSummary {
  const { settings: _settings, version: _version, ...rest } = p;
  return rest;
}

let uuidCounter = 0;
export function uuid(): string {
  uuidCounter += 1;
  return `00000000-0000-4000-8000-${uuidCounter.toString(16).padStart(12, '0')}`;
}

interface CompiledRoute {
  method: string;
  regex: RegExp;
  keys: string[];
  handler: Handler;
}

/**
 * A stateful, contract-shaped stand-in for the Management API, installed with `page.route`.
 * Requests nobody handles are answered with a 501 problem and recorded in `unhandled`.
 */
export class MockApi {
  readonly calls: RecordedCall[] = [];
  readonly unhandled: string[] = [];
  private readonly routes: CompiledRoute[] = [];

  constructor(readonly state: MockState) {
    registerDefaults(this);
  }

  /** Registers a handler; later registrations take precedence over earlier ones. */
  on(method: string, pattern: string, handler: Handler): this {
    const keys: string[] = [];
    const source = pattern
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/:(\w+)/g, (_m, key: string) => {
        keys.push(key);
        return '([^/]+)';
      });
    this.routes.unshift({ method, regex: new RegExp(`^${source}$`), keys, handler });
    return this;
  }

  callsTo(method: string, path: string | RegExp): RecordedCall[] {
    return this.calls.filter(
      (c) =>
        c.method === method && (typeof path === 'string' ? c.path === path : path.test(c.path)),
    );
  }

  async install(page: Page): Promise<void> {
    await page.route(
      (url) => url.pathname.startsWith('/api/v1/'),
      (route) => this.dispatch(route),
    );
  }

  private async dispatch(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.slice('/api/v1'.length);
    const method = request.method();
    let body: unknown = undefined;
    const raw = request.postData();
    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = raw;
      }
    }
    this.calls.push({ method, path, query: url.search, body });

    for (const r of this.routes) {
      if (r.method !== method) continue;
      const match = r.regex.exec(path);
      if (!match) continue;
      const params = Object.fromEntries(
        r.keys.map((k, i) => [k, decodeURIComponent(match[i + 1])]),
      );
      const reply = await r.handler({
        method,
        path,
        params,
        query: url.searchParams,
        body,
        headers: request.headers(),
      });
      await fulfil(route, reply);
      return;
    }
    this.unhandled.push(`${method} ${path}${url.search}`);
    await fulfil(
      route,
      problem(501, 'not_mocked', 'Not mocked', `${method} ${path} has no e2e mock.`),
    );
  }
}

async function fulfil(route: Route, reply: MockReply): Promise<void> {
  const status = reply.status ?? 200;
  const headers = { ...(reply.headers ?? {}) };
  if (status === 204 || reply.json === undefined) {
    await route.fulfill({ status, headers });
    return;
  }
  headers['content-type'] ??= 'application/json';
  await route.fulfill({ status, headers, body: JSON.stringify(reply.json) });
}

function requireAuth(req: MockRequest): MockReply | null {
  return req.headers['authorization']?.startsWith('Bearer ')
    ? null
    : problem(401, 'unauthenticated', 'Unauthenticated', 'Sign in to continue.');
}

function registerDefaults(api: MockApi): void {
  const s = api.state;
  const project = (id: string) => s.projects.find((p) => p.id === id);
  const tools = (id: string) => s.tools.get(id) ?? [];
  const withAuth =
    (handler: Handler): Handler =>
    (req) =>
      requireAuth(req) ?? handler(req);
  const get = (pattern: string, handler: Handler) => api.on('GET', pattern, withAuth(handler));
  const post = (pattern: string, handler: Handler) => api.on('POST', pattern, withAuth(handler));
  const put = (pattern: string, handler: Handler) => api.on('PUT', pattern, withAuth(handler));
  const del = (pattern: string, handler: Handler) => api.on('DELETE', pattern, withAuth(handler));
  const inProject =
    (handler: (p: ProjectDetail, req: MockRequest) => MockReply): Handler =>
    (req) => {
      const p = project(req.params['id']);
      return p ? handler(p, req) : problem(404, 'not_found', 'Not found', 'Project not found.');
    };

  // ------------------------------------------------------------ Auth (public)
  api.on('POST', '/auth/login', (req) => {
    if (req.body?.email === fx.USER.email && req.body?.password === fx.PASSWORD)
      return ok(fx.authResponse(++s.tokenCounter));
    return problem(
      401,
      'invalid_credentials',
      'Invalid credentials',
      'Email or password is incorrect.',
    );
  });
  api.on('POST', '/auth/refresh', (req) =>
    typeof req.body?.refreshToken === 'string' && req.body.refreshToken.startsWith('rt_')
      ? ok(fx.authResponse(++s.tokenCounter))
      : problem(
          401,
          'invalid_token',
          'Invalid refresh token',
          'The refresh token is invalid or expired.',
        ),
  );
  post('/auth/logout', () => noContent());
  get('/auth/me', () => ok({ user: fx.USER, memberships: [fx.MEMBERSHIP] }));
  get('/organizations', () => ok([fx.ORGANIZATION]));
  get('/organizations/:orgId', () => ok(fx.ORGANIZATION));
  get('/organizations/:orgId/members', () => ok(fx.MEMBERS));
  get('/audit-logs', (req) => ok(paginate(fx.auditEvents(), req.query)));

  // ------------------------------------------------------------ System
  api.on('GET', '/system/health', () =>
    ok({
      status: 'UP',
      components: { database: 'UP', redis: 'UP', generator: 'UP', runtime: 'UP' },
    }),
  );
  get('/system/info', () => ok(fx.SYSTEM_INFO));
  get('/ai/providers', () => ok(fx.SYSTEM_INFO.ai));
  get('/templates', () => ok(fx.TEMPLATES));

  // ------------------------------------------------------------ Dashboard
  get('/dashboard', () => {
    const allTools = [...s.tools.values()].flat();
    const servers = [...s.servers.values()].flat();
    const running = servers.filter((x) => x.status === 'RUNNING');
    const body: DashboardResponse = {
      totals: {
        projects: s.projects.length,
        servers: servers.length,
        runningServers: running.length,
        stoppedServers: servers.length - running.length,
        healthyServers: running.filter((x) => x.health === 'HEALTHY').length,
        unhealthyServers: servers.filter((x) => x.health === 'UNHEALTHY').length,
        tools: allTools.length,
        enabledTools: allTools.filter((t) => t.enabled).length,
        executions24h: s.projects.length ? 1284 : 0,
        failedExecutions24h: s.projects.length ? 17 : 0,
        errorRate24h: s.projects.length ? 17 / 1284 : 0,
        avgDurationMs24h: s.projects.length ? 86 : 0,
        activeDeployments: s.deployments.filter((d) => d.status === 'RUNNING').length,
        pendingApprovals: allTools.filter((t) => t.approval.status === 'pending').length,
      },
      executionSeries: s.projects.length ? fx.executionSeries() : [],
      recentActivity: s.projects.length ? fx.auditEvents() : [],
      recentDeployments: s.deployments.slice(0, 5),
      projects: s.projects.map(summary),
    };
    return ok(body);
  });

  // ------------------------------------------------------------ Projects
  get('/projects', (req) => {
    const q = req.query.get('q')?.toLowerCase();
    const status = req.query.get('status');
    const items = s.projects
      .filter((p) => (!q || p.name.toLowerCase().includes(q)) && (!status || p.status === status))
      .map(summary);
    return ok(paginate(items, req.query));
  });
  post('/projects', (req) => {
    const body = req.body as CreateProject;
    if (!body?.name?.trim())
      return problem(422, 'validation_failed', 'Validation failed', 'The request is invalid.', {
        errors: [{ field: 'name', message: 'must not be blank' }],
      });
    const id = uuid();
    const slug = body.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const manifestTools = body.manifest?.tools ?? [];
    const created: ProjectDetail = fx.bikeProject({
      id,
      organizationId: body.organizationId ?? fx.ORG_ID,
      name: body.name.trim(),
      slug,
      description: body.description ?? '',
      domain: body.domain,
      language: body.language ?? 'python',
      status: 'DRAFT',
      toolCount: manifestTools.length,
      enabledToolCount: manifestTools.length,
      pendingApprovalCount: manifestTools.filter(
        (t) => t.operation && t.operation !== 'read' && t.approval?.status !== 'approved',
      ).length,
      resourceCount: body.manifest?.resources?.length ?? 0,
      promptCount: body.manifest?.prompts?.length ?? 0,
      integrationCount: body.manifest?.integrations?.length ?? 0,
      serverStatus: null,
      latestVersion: undefined,
      createdAt: fx.NOW,
      updatedAt: fx.NOW,
      version: 0,
    });
    s.projects.unshift(created);
    s.tools.set(
      id,
      manifestTools.map((spec, i) => fx.toolFromSpec(spec, uuid(), i, id)),
    );
    s.versions.set(id, []);
    s.servers.set(id, []);
    return { status: 201, json: created, headers: { location: `/api/v1/projects/${id}` } };
  });
  get(
    '/projects/:id',
    inProject((p) => ok(p)),
  );
  get(
    '/projects/:id/manifest',
    inProject((p) =>
      ok({
        manifest: {
          ...fx.BIKE_MANIFEST,
          metadata: { ...fx.BIKE_MANIFEST.metadata, displayName: p.name },
          tools: tools(p.id).map((t) => t.spec),
        },
        version: p.version,
      }),
    ),
  );
  post(
    '/projects/:id/validate',
    inProject(() =>
      ok({ valid: true, lint: { ok: true, errors: 0, warnings: 0, issues: [] }, schemaErrors: [] }),
    ),
  );
  get(
    '/projects/:id/env-requirements',
    inProject((p) => ok(p.id === fx.PROJECT_ID ? fx.bikeIntegration().requiredEnv : [])),
  );
  get(
    '/projects/:id/environments',
    inProject((p) => {
      const envs: ProjectEnvironment[] = ['development', 'staging', 'production'].map(
        (name, i) => ({
          id: `0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5${i}`,
          name,
          variables: {},
          updatedAt: p.updatedAt,
        }),
      );
      return ok(envs);
    }),
  );
  get(
    '/projects/:id/credentials',
    inProject(() => ok([])),
  );
  get(
    '/projects/:id/integrations',
    inProject((p) => ok(p.id === fx.PROJECT_ID ? [fx.bikeIntegration()] : [])),
  );
  get(
    '/projects/:id/resources',
    inProject(() => ok([])),
  );
  get(
    '/projects/:id/prompts',
    inProject(() => ok([])),
  );

  // ------------------------------------------------------------ Tools
  get(
    '/projects/:id/tools',
    inProject((p) => ok(tools(p.id))),
  );
  get(
    '/projects/:id/tools/:toolId',
    inProject((p, req) => {
      const tool = tools(p.id).find((t) => t.id === req.params['toolId']);
      return tool ? ok(tool) : problem(404, 'not_found', 'Not found', 'Tool not found.');
    }),
  );
  post(
    '/projects/:id/tools',
    inProject((p, req) => {
      const spec = req.body as ToolSpec;
      if (tools(p.id).some((t) => t.name === spec.name))
        return problem(
          409,
          'duplicate_name',
          'Conflict',
          `A tool named ${spec.name} already exists.`,
        );
      const tool = fx.toolFromSpec(spec, uuid(), tools(p.id).length, p.id);
      tool.createdAt = tool.updatedAt = fx.NOW;
      s.tools.set(p.id, [...tools(p.id), tool]);
      p.toolCount += 1;
      p.enabledToolCount += tool.enabled ? 1 : 0;
      return {
        status: 201,
        json: tool,
        headers: { location: `/api/v1/projects/${p.id}/tools/${tool.id}` },
      };
    }),
  );
  get(
    '/projects/:id/tools/:toolId/revisions',
    inProject(() => ok([])),
  );

  // ------------------------------------------------------------ Generation, versions, servers, deployments
  post(
    '/projects/:id/preview',
    inProject(() => ok(fx.previewResult())),
  );
  get(
    '/projects/:id/versions',
    inProject((p) => ok(s.versions.get(p.id) ?? [])),
  );
  get(
    '/projects/:id/versions/:versionId',
    inProject((p, req) => {
      const version = (s.versions.get(p.id) ?? []).find((v) => v.id === req.params['versionId']);
      return version
        ? ok(fx.versionDetail(version))
        : problem(404, 'not_found', 'Not found', 'Version not found.');
    }),
  );
  get(
    '/projects/:id/versions/:versionId/files/content',
    inProject((_p, req) => {
      const file = fx.previewResult().files.find((f) => f.path === req.query.get('path'));
      return file
        ? ok(file)
        : problem(404, 'not_found', 'Not found', 'File not found in this version.');
    }),
  );
  get(
    '/projects/:id/repository',
    inProject(() => problem(404, 'not_found', 'Not found', 'No repository is linked.')),
  );
  get(
    '/projects/:id/servers',
    inProject((p) => ok(s.servers.get(p.id) ?? [])),
  );
  get(
    '/projects/:id/servers/:serverId/logs',
    inProject(() => ok(fx.serverLogs())),
  );
  get(
    '/projects/:id/client-configs',
    inProject((p, req) => {
      const serverId = req.query.get('serverId');
      const server = (s.servers.get(p.id) ?? []).find((x) => x.id === serverId);
      const deployment = s.deployments.find((d) => d.serverId === serverId);
      return ok(
        fx.clientConfigs(
          server?.endpointUrl ?? deployment?.endpointUrl ?? 'http://localhost:8000/mcp',
        ),
      );
    }),
  );
  get(
    '/projects/:id/deployments',
    inProject((p) => ok(s.deployments.filter((d) => d.projectId === p.id))),
  );
  get('/deployments', (req) => {
    const status = req.query.get('status');
    return ok(
      paginate(
        s.deployments.filter((d) => !status || d.status === status),
        req.query,
      ),
    );
  });
  post(
    '/projects/:id/deployments',
    inProject((p, req) => {
      const body = req.body as CreateDeployment;
      const version = (s.versions.get(p.id) ?? []).find((v) => v.id === body.versionId);
      if (!version) return problem(404, 'not_found', 'Not found', 'Version not found.');
      if (version.status !== 'APPROVED')
        return problem(
          422,
          'approval_required',
          'Approval required',
          `Version ${version.semver} must be approved before it can be deployed.`,
        );
      const managed = body.target === 'docker';
      const deployment: Deployment = {
        id: uuid(),
        projectId: p.id,
        projectName: p.name,
        version: { id: version.id, versionNumber: version.versionNumber, semver: version.semver },
        target: body.target,
        environment: body.environment,
        status: managed ? 'PENDING' : 'ARTIFACTS_READY',
        config: {
          replicas: body.replicas,
          namespace: body.namespace,
          imageRepository: body.imageRepository,
        },
        requestedBy: fx.USER_REF,
        createdAt: fx.NOW,
      };
      s.deployments.unshift(deployment);
      return ok(deployment, 202);
    }),
  );
  get(
    '/projects/:id/deployments/:deploymentId',
    inProject((_p, req) => {
      const d = s.deployments.find((x) => x.id === req.params['deploymentId']);
      return d
        ? ok(fx.deploymentDetail(d))
        : problem(404, 'not_found', 'Not found', 'Deployment not found.');
    }),
  );

  // ------------------------------------------------------------ Playground
  const traceAppend = (events: Omit<TraceEvent, 'seq' | 'ts'>[]) => {
    for (const e of events)
      s.trace.push({ ...e, seq: s.trace.length + 1, ts: new Date().toISOString() });
  };
  post('/playground/sessions', (req) => {
    const server = [...s.servers.values()].flat().find((x) => x.id === req.body?.serverId);
    if (!server || server.status !== 'RUNNING')
      return problem(
        409,
        'server_not_running',
        'Server not running',
        'Start the server before connecting.',
      );
    s.trace = [];
    traceAppend([
      {
        direction: 'outgoing',
        kind: 'request',
        method: 'initialize',
        id: 0,
        payload: {
          jsonrpc: '2.0',
          id: 0,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            clientInfo: { name: 'mcpforge-playground', version: '0.1.0' },
          },
        },
      },
      {
        direction: 'incoming',
        kind: 'response',
        method: 'initialize',
        id: 0,
        durationMs: 12,
        payload: {
          jsonrpc: '2.0',
          id: 0,
          result: { protocolVersion: '2025-11-25', serverInfo: fx.PLAYGROUND_SESSION.serverInfo },
        },
      },
      {
        direction: 'outgoing',
        kind: 'notification',
        method: 'notifications/initialized',
        payload: { jsonrpc: '2.0', method: 'notifications/initialized' },
      },
    ]);
    return ok(fx.PLAYGROUND_SESSION, 201);
  });
  get('/playground/sessions/:sid/catalog', () => {
    traceAppend([
      {
        direction: 'outgoing',
        kind: 'request',
        method: 'tools/list',
        id: 1,
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      },
      {
        direction: 'incoming',
        kind: 'response',
        method: 'tools/list',
        id: 1,
        durationMs: 4,
        payload: { jsonrpc: '2.0', id: 1, result: { tools: fx.CATALOG.tools } },
      },
    ]);
    return ok(fx.CATALOG);
  });
  post('/playground/sessions/:sid/tools/call', (req) => {
    const id = s.trace.length + 1;
    const rows = req.body?.name === 'list_bikes' ? fx.BIKES : [];
    const result: ExecutionResult = {
      ok: true,
      isError: false,
      durationMs: 38,
      content: [{ type: 'text', text: JSON.stringify(rows) }],
      structuredContent: { result: rows },
    };
    traceAppend([
      {
        direction: 'outgoing',
        kind: 'request',
        method: 'tools/call',
        id,
        payload: {
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: { name: req.body?.name, arguments: req.body?.arguments ?? {} },
        },
      },
      {
        direction: 'incoming',
        kind: 'response',
        method: 'tools/call',
        id,
        durationMs: 38,
        payload: {
          jsonrpc: '2.0',
          id,
          result: {
            content: result.content,
            structuredContent: result.structuredContent,
            isError: false,
          },
        },
      },
    ]);
    return ok(result);
  });
  get('/playground/sessions/:sid/trace', (req) => {
    const after = Number(req.query.get('after') ?? 0);
    return ok({ events: s.trace.filter((e) => e.seq > after) });
  });
  post('/playground/sessions/:sid/ping', () => ok({ ok: true, durationMs: 3 }));
  del('/playground/sessions/:sid', () => noContent());

  // ------------------------------------------------------------ Monitoring and access
  get('/monitoring/overview', () => ok(fx.monitoringOverview()));
  get(
    '/projects/:id/monitoring',
    inProject(() => ok(fx.projectMonitoring())),
  );
  get(
    '/projects/:id/permissions',
    inProject(() => ok(fx.PERMISSIONS)),
  );
  get(
    '/projects/:id/api-keys',
    inProject(() => ok(fx.API_KEYS)),
  );

  // ------------------------------------------------------------ AI
  post('/ai/spec', () => ok(fx.AI_DRAFT));
  get('/ai/history', (req) => ok(paginate([], req.query)));
}
