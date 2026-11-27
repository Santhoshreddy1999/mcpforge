/**
 * Contract-shaped fixtures (docs/api/management-api.md) built around the canonical example
 * manifest `shared/examples/bike-manager.yaml`.
 */
import type {
  AiSpecResponse,
  ApiKey,
  AuditEvent,
  AuthResponse,
  Catalog,
  ClientConfig,
  Deployment,
  DeploymentDetail,
  Integration,
  LogLine,
  McpServer,
  Member,
  Membership,
  MonitoringOverview,
  Organization,
  PlaygroundSession,
  PreviewResult,
  ProjectDetail,
  ProjectMonitoring,
  ProjectPermission,
  ProjectSettings,
  SeriesPoint,
  ServerVersion,
  ServerVersionDetail,
  SystemInfo,
  TemplateSummary,
  Tool,
  User,
  UserRef,
} from '../../src/app/core/models/api';
import type { Manifest, ToolSpec } from '../../src/app/core/models/manifest';

export const NOW = '2026-11-27T09:30:00Z';
export const hoursAgo = (h: number) =>
  new Date(Date.parse(NOW) - h * 3_600_000).toISOString().replace(/\.\d{3}Z$/, 'Z');

export const PASSWORD = 'correct-Horse-battery-9';

export const USER: User = {
  id: '5b0f3c1e-8d2a-4c37-9a51-3f4e2a7b9c01',
  email: 'ada@example.com',
  displayName: 'Ada Lovelace',
  createdAt: '2026-09-14T08:12:00Z',
  lastLoginAt: hoursAgo(20),
};
export const USER_REF: UserRef = { id: USER.id, displayName: USER.displayName, email: USER.email };

export const ORG_ID = '2f9d6a40-1c3b-4e8f-b2a7-6d5c4e3f2a10';
export const MEMBERSHIP: Membership = {
  organizationId: ORG_ID,
  organizationName: 'Acme Mobility',
  organizationSlug: 'acme-mobility',
  role: 'OWNER',
};
export const ORGANIZATION: Organization = {
  id: ORG_ID,
  name: 'Acme Mobility',
  slug: 'acme-mobility',
  plan: 'TEAM',
  memberCount: 4,
  myRole: 'OWNER',
  createdAt: '2026-09-14T08:12:00Z',
};

export function authResponse(n: number): AuthResponse {
  return {
    accessToken: `eyJhbGciOiJIUzI1NiJ9.access-${n}.sig`,
    refreshToken: `rt_${n}_6c1f0b2e9d`,
    tokenType: 'Bearer',
    expiresIn: 900,
    user: USER,
    memberships: [MEMBERSHIP],
  };
}

export const PROJECT_ID = '8c2e1f7a-4b6d-4f3e-9a2c-1d0e5f6a7b81';
export const SERVER_ID = 'c41a9e72-3f5b-4d8c-a6e1-9b2f7d3c5e04';
export const SESSION_ID = 'pg_0f3c9a7e5b1d';

export const BIKE_MANIFEST: Manifest = {
  apiVersion: 'mcpforge.dev/v1',
  kind: 'MCPServer',
  metadata: {
    name: 'bike-manager',
    displayName: 'Bike Manager',
    description: 'Fuel, mileage, service and expense tracking for personal motorcycles.',
    version: '0.1.0',
    domain: 'Personal vehicles',
    tags: ['vehicles', 'finance'],
  },
  runtime: { language: 'python', transports: ['stdio', 'streamable-http'], http: { port: 8000 } },
  auth: { type: 'api_key' },
  integrations: [
    {
      id: 'bikes_db',
      type: 'postgres',
      name: 'Bike database',
      description: 'PostgreSQL database of the bike management application.',
      readOnly: false,
    },
  ],
  tools: [
    {
      name: 'list_bikes',
      description:
        'List all bikes with their make, model, registration and current odometer reading.',
      input: { type: 'object', properties: {} },
      output: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'integer' },
            name: { type: 'string' },
            make: { type: 'string' },
            model: { type: 'string' },
            registration: { type: 'string' },
            odometer_km: { type: 'number' },
          },
          required: ['id', 'name'],
        },
      },
      handler: {
        type: 'sql',
        integration: 'bikes_db',
        statement:
          'SELECT b.id, b.name, b.make, b.model, b.registration,\n       COALESCE(MAX(f.odometer_km), b.initial_odometer_km)::float AS odometer_km\nFROM bikes b LEFT JOIN fuel_records f ON f.bike_id = b.id\nGROUP BY b.id ORDER BY b.name\n',
      },
    },
    {
      name: 'get_fuel_records',
      description:
        'Fetch fuel fill-ups for a bike, newest first, optionally limited to a date range.',
      input: {
        type: 'object',
        properties: {
          bike_id: { type: 'integer', description: 'Bike identifier from list_bikes.', minimum: 1 },
          since: {
            type: 'string',
            format: 'date',
            description: 'Only include fill-ups on or after this date.',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 500,
            default: 50,
            description: 'Maximum records to return.',
          },
        },
        required: ['bike_id'],
      },
      handler: {
        type: 'sql',
        integration: 'bikes_db',
        statement:
          'SELECT id, filled_at, litres::float, price_per_litre::float, odometer_km::float, station\nFROM fuel_records\nWHERE bike_id = :bike_id AND (CAST(:since AS date) IS NULL OR filled_at >= CAST(:since AS date))\nORDER BY filled_at DESC, id DESC\nLIMIT :limit\n',
        maxRows: 500,
      },
    },
    {
      name: 'add_fuel_entry',
      description: 'Record a fuel fill-up for a bike. Use this after the user reports refuelling.',
      operation: 'write',
      approval: {
        status: 'approved',
        approvedBy: 'owner@example.com',
        note: 'Inserts a single fuel record.',
      },
      input: {
        type: 'object',
        properties: {
          bike_id: { type: 'integer', minimum: 1, description: 'Bike identifier.' },
          filled_at: { type: 'string', format: 'date', description: 'Date of the fill-up.' },
          litres: {
            type: 'number',
            exclusiveMinimum: 0,
            maximum: 100,
            description: 'Litres of fuel added.',
          },
          price_per_litre: {
            type: 'number',
            exclusiveMinimum: 0,
            description: 'Price paid per litre.',
          },
          odometer_km: {
            type: 'number',
            minimum: 0,
            description: 'Odometer reading at the fill-up.',
          },
          station: { type: 'string', maxLength: 120, description: 'Fuel station name.' },
        },
        required: ['bike_id', 'filled_at', 'litres', 'price_per_litre', 'odometer_km'],
      },
      output: {
        type: 'object',
        properties: { id: { type: 'integer' }, total_cost: { type: 'number' } },
        required: ['id'],
      },
      handler: {
        type: 'sql',
        integration: 'bikes_db',
        mode: 'one',
        statement:
          'INSERT INTO fuel_records (bike_id, filled_at, litres, price_per_litre, odometer_km, station)\nVALUES (:bike_id, :filled_at, :litres, :price_per_litre, :odometer_km, :station)\nRETURNING id, (litres * price_per_litre)::float AS total_cost\n',
      },
      access: { scopes: ['fuel:write'] },
    },
    {
      name: 'get_service_history',
      description: 'View the service history of a bike including work done, workshop and cost.',
      input: {
        type: 'object',
        properties: { bike_id: { type: 'integer', minimum: 1, description: 'Bike identifier.' } },
        required: ['bike_id'],
      },
      handler: {
        type: 'sql',
        integration: 'bikes_db',
        statement:
          'SELECT id, serviced_at, odometer_km::float, workshop, description, cost::float\nFROM service_records WHERE bike_id = :bike_id ORDER BY serviced_at DESC\n',
      },
    },
  ],
  resources: [
    {
      uri: 'bikes://{bike_id}/summary',
      name: 'bike_summary',
      description: 'Latest odometer, fuel efficiency and last service for a bike.',
      parameterTypes: { bike_id: 'integer' },
      handler: {
        type: 'sql',
        integration: 'bikes_db',
        mode: 'one',
        statement: 'SELECT b.id, b.name FROM bikes b WHERE b.id = :bike_id\n',
      },
    },
  ],
  prompts: [
    {
      name: 'monthly_report',
      description: 'Draft a monthly cost and efficiency report for a bike.',
      arguments: [
        { name: 'bike_id', description: 'Bike identifier', required: true },
        { name: 'month', description: 'Month in YYYY-MM format' },
      ],
      messages: [
        {
          role: 'user',
          content:
            'Using the bike-manager tools, prepare a report for bike {{bike_id}} for {{month}}.',
        },
      ],
    },
  ],
};

export const SETTINGS: ProjectSettings = {
  metadata: { version: '0.1.0', tags: ['vehicles', 'finance'] },
  runtime: {
    language: 'python',
    transports: ['stdio', 'streamable-http'],
    http: { host: '0.0.0.0', port: 8000, path: '/mcp', stateless: false, jsonResponse: false },
  },
  auth: {
    type: 'api_key',
    apiKey: { header: 'authorization' },
    oauth2: null,
    localScopes: ['fuel:write'],
  },
  env: [],
  security: {
    allowedHosts: [],
    allowPrivateNetworks: false,
    maxRequestBytes: 1_048_576,
    rateLimit: { requestsPerMinute: 120, burst: 30 },
    trustedHosts: [],
    corsOrigins: [],
  },
  observability: {
    metrics: true,
    logLevel: 'INFO',
    logFormat: 'json',
    telemetry: { enabled: true },
  },
  deployment: { target: 'docker', imageRepository: null, replicas: 1, environments: {} },
  devFixtures: {},
};

const TOOL_IDS = [
  '1a7e3c90-5b2d-4e6f-8a1c-0d9e8f7a6b01',
  '1a7e3c90-5b2d-4e6f-8a1c-0d9e8f7a6b02',
  '1a7e3c90-5b2d-4e6f-8a1c-0d9e8f7a6b03',
  '1a7e3c90-5b2d-4e6f-8a1c-0d9e8f7a6b04',
];

export function toolFromSpec(
  spec: ToolSpec,
  id: string,
  position: number,
  projectId = PROJECT_ID,
): Tool {
  const operation = spec.operation ?? 'read';
  const approval: Tool['approval'] =
    operation === 'read'
      ? { status: 'not_required' }
      : spec.approval?.status === 'approved'
        ? {
            status: 'approved',
            approvedBy: USER_REF,
            approvedAt: hoursAgo(70),
            note: spec.approval.note ?? undefined,
          }
        : { status: 'pending' };
  return {
    id,
    projectId,
    name: spec.name,
    title: spec.title ?? undefined,
    description: spec.description,
    enabled: spec.enabled ?? true,
    operation,
    approval,
    registered: approval.status !== 'pending',
    handlerType: spec.handler.type,
    integrationKey: 'integration' in spec.handler ? spec.handler.integration : undefined,
    spec: { ...spec, operation, approval: { status: approval.status } },
    version: spec.version ?? '1.0.0',
    revision: 1,
    position,
    createdAt: hoursAgo(96),
    updatedAt: hoursAgo(72),
  };
}

export function bikeTools(): Tool[] {
  return (BIKE_MANIFEST.tools ?? []).map((spec, i) => toolFromSpec(spec, TOOL_IDS[i], i));
}

export function bikeProject(overrides: Partial<ProjectDetail> = {}): ProjectDetail {
  return {
    id: PROJECT_ID,
    organizationId: ORG_ID,
    name: 'Bike Manager',
    slug: 'bike-manager',
    description: 'Fuel, mileage, service and expense tracking for personal motorcycles.',
    domain: 'Personal vehicles',
    language: 'python',
    status: 'ACTIVE',
    toolCount: 4,
    enabledToolCount: 4,
    pendingApprovalCount: 0,
    resourceCount: 1,
    promptCount: 1,
    integrationCount: 1,
    serverStatus: 'RUNNING',
    latestVersion: {
      id: VERSION_IDS[2],
      versionNumber: 3,
      semver: '0.1.2',
      status: 'GENERATED',
      createdAt: hoursAgo(2),
    },
    myRole: 'ADMIN',
    createdAt: hoursAgo(96),
    updatedAt: hoursAgo(2),
    settings: SETTINGS,
    version: 7,
    ...overrides,
  };
}

export const VERSION_IDS = [
  '3e5a7c91-2b4d-4f6e-8a0c-1e3f5a7b9d01',
  '3e5a7c91-2b4d-4f6e-8a0c-1e3f5a7b9d02',
  '3e5a7c91-2b4d-4f6e-8a0c-1e3f5a7b9d03',
];

export function bikeVersions(): ServerVersion[] {
  const base = {
    projectId: PROJECT_ID,
    language: 'python' as const,
    toolCount: 4,
    fileCount: 31,
    artifactSize: 48_213,
    excludedTools: [],
    lintSummary: { errors: 0, warnings: 1 },
    createdBy: USER_REF,
  };
  return [
    {
      ...base,
      id: VERSION_IDS[2],
      versionNumber: 3,
      semver: '0.1.2',
      manifestHash: 'sha256:9f2c4e6a8b0d1f3e5a7c9e1b3d5f7a9c',
      status: 'GENERATED',
      changelog: 'Add service history tool.',
      createdAt: hoursAgo(2),
    },
    {
      ...base,
      id: VERSION_IDS[1],
      versionNumber: 2,
      semver: '0.1.1',
      manifestHash: 'sha256:5d7f9a1c3e5b7d9f1a3c5e7b9d1f3a5c',
      status: 'REJECTED',
      changelog: 'Experimental expense summary.',
      approvalNote: 'The expense query scans every row; add a date filter.',
      createdAt: hoursAgo(30),
    },
    {
      ...base,
      id: VERSION_IDS[0],
      versionNumber: 1,
      semver: '0.1.0',
      manifestHash: 'sha256:1b3d5f7a9c1e3b5d7f9a1c3e5b7d9f1a',
      status: 'APPROVED',
      toolCount: 3,
      changelog: 'First version: bikes and fuel records.',
      approvedBy: USER_REF,
      approvedAt: hoursAgo(68),
      approvalNote: 'Reviewed the generated SQL.',
      createdAt: hoursAgo(70),
    },
  ];
}

export function bikeServer(): McpServer {
  return {
    id: SERVER_ID,
    projectId: PROJECT_ID,
    environment: 'development',
    name: 'bike-manager-development',
    status: 'RUNNING',
    health: 'HEALTHY',
    transport: 'streamable-http',
    currentVersion: { id: VERSION_IDS[0], versionNumber: 1, semver: '0.1.0', status: 'APPROVED' },
    endpointUrl: 'http://localhost:8090/mcp/bike-manager-development/mcp',
    startedAt: hoursAgo(5),
    lastHealthAt: hoursAgo(0.01),
    uptimeSeconds: 18_000,
    isolation: 'container',
  };
}

export function bikeIntegration(): Integration {
  return {
    id: '6f1d3b5a-7c9e-4a2b-8d0f-2e4c6a8b0d11',
    projectId: PROJECT_ID,
    key: 'bikes_db',
    type: 'postgres',
    name: 'Bike database',
    description: 'PostgreSQL database of the bike management application.',
    readOnly: false,
    config: BIKE_MANIFEST.integrations![0],
    status: 'OK',
    statusMessage: 'Connected to PostgreSQL 17.2',
    lastTestedAt: hoursAgo(5),
    usedBy: {
      tools: ['list_bikes', 'get_fuel_records', 'add_fuel_entry', 'get_service_history'],
      resources: ['bike_summary'],
    },
    requiredEnv: [
      {
        name: 'BIKES_DB_DSN',
        description: 'Connection string for Bike database.',
        required: true,
        secret: true,
        source: 'integration:bikes_db',
        satisfiedBy: 'credential',
        credentialId: '7a9c1e3b-5d7f-4a1c-9e3b-5d7f9a1c3e01',
      },
    ],
    createdAt: hoursAgo(96),
    updatedAt: hoursAgo(5),
  };
}

export function bikeDeployment(): Deployment {
  return {
    id: '9d1f3a5c-7e9b-4d1f-a3c5-e7b9d1f3a501',
    projectId: PROJECT_ID,
    projectName: 'Bike Manager',
    serverId: 'e2a4c6e8-0a2c-4e6a-8c0e-2a4c6e8a0c02',
    version: { id: VERSION_IDS[0], versionNumber: 1, semver: '0.1.0' },
    target: 'docker',
    environment: 'production',
    status: 'RUNNING',
    imageRef: 'mcpforge/bike-manager:0.1.0',
    endpointUrl: 'http://localhost:8090/mcp/bike-manager-production/mcp',
    config: {},
    requestedBy: USER_REF,
    startedAt: hoursAgo(66),
    finishedAt: hoursAgo(65.9),
    createdAt: hoursAgo(66),
  };
}

export function deploymentDetail(d: Deployment): DeploymentDetail {
  return {
    ...d,
    log: [
      `[${d.createdAt}] Deployment requested for version ${d.version.versionNumber} (${d.version.semver})`,
      `[${d.createdAt}] Queued`,
    ].join('\n'),
    artifacts: [],
  };
}

export const PLAYGROUND_SESSION: PlaygroundSession = {
  sessionId: SESSION_ID,
  target: {
    kind: 'managed',
    serverId: SERVER_ID,
    url: bikeServer().endpointUrl!,
    transport: 'streamable-http',
  },
  serverInfo: { name: 'bike-manager', version: '0.1.0', title: 'Bike Manager' },
  protocolVersion: '2025-11-25',
  capabilities: {
    tools: { listChanged: true },
    resources: { listChanged: false },
    prompts: { listChanged: false },
    logging: {},
  },
  instructions: 'Use list_bikes first to find bike ids.',
  createdAt: NOW,
};

export const CATALOG: Catalog = {
  tools: (BIKE_MANIFEST.tools ?? [])
    .filter((t) => t.name !== 'get_service_history')
    .map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: (t.input ?? { type: 'object', properties: {} }) as unknown as Record<
        string,
        unknown
      >,
      ...(t.output ? { outputSchema: t.output as unknown as Record<string, unknown> } : {}),
      annotations: { readOnlyHint: (t.operation ?? 'read') === 'read' },
    })),
  resources: [],
  resourceTemplates: [
    {
      uriTemplate: 'bikes://{bike_id}/summary',
      name: 'bike_summary',
      description: 'Latest odometer, fuel efficiency and last service for a bike.',
      mimeType: 'application/json',
    },
  ],
  prompts: [
    {
      name: 'monthly_report',
      description: 'Draft a monthly cost and efficiency report for a bike.',
      arguments: BIKE_MANIFEST.prompts![0].arguments!.map((a) => ({
        name: a.name,
        description: a.description ?? undefined,
        required: a.required,
      })),
    },
  ],
};

export const BIKES = [
  {
    id: 1,
    name: 'Daily',
    make: 'Honda',
    model: 'CB350',
    registration: 'KA01AB1234',
    odometer_km: 12190,
  },
  {
    id: 2,
    name: 'Weekend',
    make: 'Royal Enfield',
    model: 'Himalayan',
    registration: 'KA02CD5678',
    odometer_km: 4780,
  },
];

export const AI_DRAFT: AiSpecResponse = {
  manifest: {
    ...BIKE_MANIFEST,
    tools: BIKE_MANIFEST.tools!.map((t) =>
      t.operation === 'write' ? { ...t, approval: { status: 'pending' } } : t,
    ),
  },
  rationale:
    'Bike data lives in **PostgreSQL**, so every tool is a parameterised SQL query on the `bikes_db` integration.\n\n- Reads (`list_bikes`, `get_fuel_records`, `get_service_history`) need no approval.\n- `add_fuel_entry` writes data and starts **pending approval**.',
  warnings: ['Provide BIKES_DB_DSN as a secret before running the server.'],
  lint: {
    ok: true,
    errors: 0,
    warnings: 1,
    issues: [
      {
        severity: 'warning',
        code: 'tool.output.missing',
        path: 'tools[3]',
        message: 'get_service_history declares no output schema.',
        hint: 'Typed output helps clients render results.',
      },
    ],
  },
  provider: 'offline',
  model: 'template-planner-1',
  steps: [
    { node: 'plan', status: 'ok', detail: 'Identified 4 tools, 1 resource and 1 prompt.' },
    { node: 'draft', status: 'ok', detail: 'Drafted the manifest.' },
    { node: 'validate', status: 'repaired', detail: 'Added missing minimum on bike_id.' },
    { node: 'lint', status: 'ok', detail: '0 errors, 1 warning.' },
  ],
  generationId: '4b6d8f0a-2c4e-4a6c-8e0a-2c4e6a8c0e01',
};

export const TEMPLATES: TemplateSummary[] = [
  {
    id: 'postgres-analytics',
    name: 'Postgres analytics',
    description: 'Read-only analytics queries over a PostgreSQL database.',
    category: 'Data',
    language: 'python',
    tags: ['sql', 'analytics'],
    toolCount: 5,
    resourceCount: 1,
    promptCount: 1,
    integrations: ['postgres'],
    difficulty: 'starter',
  },
];

export const MEMBERS: Member[] = [
  {
    userId: USER.id,
    email: USER.email,
    displayName: USER.displayName,
    role: 'OWNER',
    joinedAt: '2026-09-14T08:12:00Z',
  },
  {
    userId: '5b0f3c1e-8d2a-4c37-9a51-3f4e2a7b9c02',
    email: 'grace@example.com',
    displayName: 'Grace Hopper',
    role: 'DEVELOPER',
    joinedAt: '2026-09-20T10:00:00Z',
  },
  {
    userId: '5b0f3c1e-8d2a-4c37-9a51-3f4e2a7b9c03',
    email: 'linus@example.com',
    displayName: 'Linus Ops',
    role: 'VIEWER',
    joinedAt: '2026-10-01T10:00:00Z',
  },
];

export const PERMISSIONS: ProjectPermission[] = [
  {
    userId: MEMBERS[2].userId,
    email: MEMBERS[2].email,
    displayName: MEMBERS[2].displayName,
    role: 'OPERATOR',
    grantedBy: USER_REF,
    createdAt: hoursAgo(200),
  },
];

export const API_KEYS: ApiKey[] = [
  {
    id: 'a1c3e5f7-9b1d-4f3a-8c5e-7a9b1c3d5e01',
    projectId: PROJECT_ID,
    name: 'CI pipeline',
    prefix: 'mcpf_7Hq2',
    scopes: ['projects:read', 'servers:operate'],
    systemManaged: false,
    lastUsedAt: hoursAgo(3),
    expiresAt: '2027-03-01T00:00:00Z',
    createdBy: USER_REF,
    createdAt: hoursAgo(300),
  },
  {
    id: 'a1c3e5f7-9b1d-4f3a-8c5e-7a9b1c3d5e02',
    projectId: PROJECT_ID,
    name: 'Telemetry ingest (development)',
    prefix: 'mcpf_K9d1',
    scopes: ['ingest'],
    systemManaged: true,
    lastUsedAt: hoursAgo(0.1),
    createdAt: hoursAgo(5),
  },
];

export function auditEvents(): AuditEvent[] {
  return [
    {
      id: 41,
      organizationId: ORG_ID,
      projectId: PROJECT_ID,
      projectName: 'Bike Manager',
      actor: { id: USER.id, type: 'USER', label: USER.displayName },
      action: 'version.generated',
      targetType: 'server_version',
      targetId: VERSION_IDS[2],
      outcome: 'SUCCESS',
      metadata: { semver: '0.1.2' },
      ipAddress: '10.0.0.12',
      createdAt: hoursAgo(2),
    },
    {
      id: 40,
      organizationId: ORG_ID,
      projectId: PROJECT_ID,
      projectName: 'Bike Manager',
      actor: { type: 'API_KEY', label: 'CI pipeline' },
      action: 'server.started',
      targetType: 'mcp_server',
      targetId: SERVER_ID,
      outcome: 'SUCCESS',
      metadata: { environment: 'development' },
      createdAt: hoursAgo(5),
    },
  ];
}

export function executionSeries(): SeriesPoint[] {
  return Array.from({ length: 24 }, (_, i) => ({
    bucket: hoursAgo(23 - i),
    executions: 30 + ((i * 17) % 40),
    errors: i % 7 === 0 ? 3 : 0,
    avgDurationMs: 70 + (i % 5) * 6,
  }));
}

const MONITORING_TOTALS = {
  executions: 1284,
  errors: 17,
  errorRate: 17 / 1284,
  avgDurationMs: 86,
  p95DurationMs: 240,
  authFailures: 2,
};

export function projectMonitoring(): ProjectMonitoring {
  return {
    range: '24h',
    totals: MONITORING_TOTALS,
    series: executionSeries(),
    tools: [
      {
        target: 'list_bikes',
        kind: 'tool',
        executions: 702,
        errors: 0,
        errorRate: 0,
        avgDurationMs: 41,
        p95DurationMs: 90,
        lastExecutedAt: hoursAgo(0.2),
      },
      {
        target: 'get_fuel_records',
        kind: 'tool',
        executions: 510,
        errors: 12,
        errorRate: 12 / 510,
        avgDurationMs: 120,
        p95DurationMs: 310,
        lastExecutedAt: hoursAgo(0.5),
      },
      {
        target: 'add_fuel_entry',
        kind: 'tool',
        executions: 72,
        errors: 5,
        errorRate: 5 / 72,
        avgDurationMs: 150,
        p95DurationMs: 420,
        lastExecutedAt: hoursAgo(1),
      },
    ],
    recentErrors: [
      {
        id: 9001,
        projectId: PROJECT_ID,
        serverId: SERVER_ID,
        kind: 'tool',
        target: 'add_fuel_entry',
        status: 'ERROR',
        durationMs: 210,
        errorCode: 'invalid_params',
        errorMessage: 'litres must be greater than 0',
        principal: 'api-key:mcpf_7Hq2',
        source: 'runtime',
        argumentsPreview: { bike_id: 1, litres: 0 },
        createdAt: hoursAgo(1),
      },
    ],
    servers: [
      {
        serverId: SERVER_ID,
        environment: 'development',
        status: 'RUNNING',
        health: 'HEALTHY',
        uptimeSeconds: 18_000,
        memoryMb: 84,
        cpuPercent: 1.5,
        lastHealthAt: hoursAgo(0.01),
      },
    ],
  };
}

export function monitoringOverview(): MonitoringOverview {
  const p = projectMonitoring();
  return {
    range: '24h',
    totals: p.totals,
    series: p.series,
    recentErrors: p.recentErrors,
    projects: [
      {
        projectId: PROJECT_ID,
        projectName: 'Bike Manager',
        executions: 1284,
        errors: 17,
        avgDurationMs: 86,
        serverStatus: 'RUNNING',
      },
    ],
    servers: [
      {
        serverId: SERVER_ID,
        projectId: PROJECT_ID,
        projectName: 'Bike Manager',
        environment: 'development',
        status: 'RUNNING',
        health: 'HEALTHY',
        lastHealthAt: hoursAgo(0.01),
      },
    ],
  };
}

const SERVER_PY = `from mcp.server.fastmcp import FastMCP

mcp = FastMCP("bike-manager")


@mcp.tool()
async def list_bikes() -> list[dict]:
    """List all bikes with their make, model, registration and current odometer reading."""
    return await db.fetch_all(LIST_BIKES_SQL)
`;

export function previewResult(): PreviewResult {
  const files = [
    {
      path: 'src/bike_manager/server.py',
      content: SERVER_PY,
      size: SERVER_PY.length,
      language: 'python',
    },
    {
      path: 'pyproject.toml',
      content: '[project]\nname = "bike-manager"\nversion = "0.1.2"\n',
      size: 51,
      language: 'toml',
    },
    {
      path: 'README.md',
      content: '# Bike Manager\n\nGenerated by MCPForge.\n',
      size: 39,
      language: 'markdown',
    },
  ];
  return {
    files,
    lint: { ok: true, errors: 0, warnings: 0, issues: [] },
    summary: {
      language: 'python',
      toolCount: 4,
      resourceCount: 1,
      promptCount: 1,
      excludedTools: [],
      fileCount: files.length,
      totalBytes: files.reduce((n, f) => n + f.size, 0),
      manifestHash: 'sha256:9f2c4e6a8b0d1f3e5a7c9e1b3d5f7a9c',
    },
  };
}

export function versionDetail(version: ServerVersion): ServerVersionDetail {
  return {
    ...version,
    manifest: BIKE_MANIFEST,
    lint: {
      ok: true,
      errors: 0,
      warnings: version.lintSummary.warnings,
      issues: version.lintSummary.warnings ? [AI_DRAFT.lint.issues[0]] : [],
    },
    files: previewResult().files.map(({ path, size, language }) => ({ path, size, language })),
  };
}

export function clientConfigs(endpointUrl: string): ClientConfig[] {
  return [
    {
      client: 'cursor',
      title: 'Cursor',
      format: 'json',
      fileName: '.cursor/mcp.json',
      content: JSON.stringify(
        {
          mcpServers: {
            'bike-manager': {
              url: endpointUrl,
              headers: { Authorization: 'Bearer ${MCPFORGE_SERVER_KEY}' },
            },
          },
        },
        null,
        2,
      ),
      instructions: ['Open Cursor Settings → MCP.', 'Paste the configuration and save.'],
    },
    {
      client: 'generic',
      title: 'Any MCP client',
      format: 'shell',
      content: `npx @modelcontextprotocol/inspector --transport http ${endpointUrl}`,
      instructions: ['Use the Streamable HTTP endpoint with an API key header.'],
    },
  ];
}

export function serverLogs(): { lines: LogLine[] } {
  return {
    lines: [
      {
        ts: hoursAgo(5),
        stream: 'system',
        message: 'Starting bike-manager 0.1.0 (container mcpforge-bike-manager-development)',
      },
      {
        ts: hoursAgo(5),
        stream: 'stdout',
        message: 'INFO  Uvicorn running on http://0.0.0.0:8000',
      },
      {
        ts: hoursAgo(1),
        stream: 'stderr',
        message: 'WARN  add_fuel_entry: invalid params (litres must be greater than 0)',
      },
    ],
  };
}

export const SYSTEM_INFO: SystemInfo = {
  version: '0.1.0',
  generator: { status: 'UP', version: '0.1.0' },
  runtime: { status: 'UP', driver: 'docker', docker: { available: true, version: '28.1.1' } },
  ai: [
    {
      id: 'offline',
      name: 'Offline templates',
      configured: true,
      defaultModel: 'template-planner-1',
      models: ['template-planner-1'],
    },
    {
      id: 'openai',
      name: 'OpenAI',
      configured: false,
      defaultModel: 'gpt-5.1',
      models: ['gpt-5.1', 'gpt-5.1-mini'],
    },
  ],
  features: { registration: true, privateNetworks: false },
};
