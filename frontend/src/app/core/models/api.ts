/**
 * DTOs of the Management API (`/api/v1`), copied from `docs/api/management-api.md`.
 */
import type {
  IntegrationSpec,
  Language,
  Manifest,
  Operation,
  ApprovalStatus,
  PromptSpec,
  ResourceSpec,
  ToolSpec,
  HandlerType,
  IntegrationType,
} from './manifest';

export type { Language } from './manifest';

export type UUID = string;
export type Instant = string;

export interface Page<T> {
  items: T[];
  page: number;
  size: number;
  totalItems: number;
  totalPages: number;
}

export interface PageQuery {
  page?: number;
  size?: number;
  sort?: string;
}

export interface LintIssue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  path: string;
  message: string;
  hint?: string | null;
}

export interface LintReport {
  ok: boolean;
  errors: number;
  warnings: number;
  issues: LintIssue[];
}

export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  code: string;
  errors?: { field: string; message: string }[];
  lint?: LintReport;
  /** Present on `422 missing_credentials` (unmet required environment variables). */
  missing?: string[];
  [extension: string]: unknown;
}

export interface UserRef {
  id: UUID;
  displayName: string;
  email?: string;
}

// ---------------------------------------------------------------- Auth

export interface User {
  id: UUID;
  email: string;
  displayName: string;
  createdAt: Instant;
  lastLoginAt?: Instant;
}

export type OrgRole = 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER';

export interface Membership {
  organizationId: UUID;
  organizationName: string;
  organizationSlug: string;
  role: OrgRole;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: User;
  memberships: Membership[];
}

export interface MeResponse {
  user: User;
  memberships: Membership[];
}

export interface RegisterRequest {
  email: string;
  password: string;
  displayName: string;
  organizationName?: string;
}

// ---------------------------------------------------------------- Organizations

export type Plan = 'FREE' | 'TEAM' | 'ENTERPRISE';

export interface Organization {
  id: UUID;
  name: string;
  slug: string;
  plan: Plan;
  memberCount: number;
  myRole: OrgRole;
  createdAt: Instant;
}

export interface Member {
  userId: UUID;
  email: string;
  displayName: string;
  role: OrgRole;
  joinedAt: Instant;
}

// ---------------------------------------------------------------- Dashboard

export interface SeriesPoint {
  bucket: Instant;
  executions: number;
  errors: number;
  avgDurationMs: number;
}

export interface DashboardTotals {
  projects: number;
  servers: number;
  runningServers: number;
  stoppedServers: number;
  healthyServers: number;
  unhealthyServers: number;
  tools: number;
  enabledTools: number;
  executions24h: number;
  failedExecutions24h: number;
  errorRate24h: number;
  avgDurationMs24h: number;
  activeDeployments: number;
  pendingApprovals: number;
}

export interface DashboardResponse {
  totals: DashboardTotals;
  executionSeries: SeriesPoint[];
  recentActivity: AuditEvent[];
  recentDeployments: Deployment[];
  projects: ProjectSummary[];
}

// ---------------------------------------------------------------- Projects

export type ProjectStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
export type ProjectRole = 'ADMIN' | 'EDITOR' | 'OPERATOR' | 'VIEWER';
export type ServerStatus =
  'STOPPED' | 'BUILDING' | 'STARTING' | 'RUNNING' | 'UNHEALTHY' | 'FAILED' | 'STOPPING';
export type VersionStatus = 'GENERATED' | 'APPROVED' | 'REJECTED' | 'SUPERSEDED';

export interface VersionRef {
  id: UUID;
  versionNumber: number;
  semver: string;
  status: VersionStatus;
  createdAt: Instant;
}

export interface ProjectSummary {
  id: UUID;
  organizationId: UUID;
  name: string;
  slug: string;
  description: string;
  domain?: string;
  language: Language;
  status: ProjectStatus;
  templateId?: string;
  toolCount: number;
  enabledToolCount: number;
  pendingApprovalCount: number;
  resourceCount: number;
  promptCount: number;
  integrationCount: number;
  serverStatus: ServerStatus | null;
  latestVersion?: VersionRef;
  myRole: ProjectRole;
  createdAt: Instant;
  updatedAt: Instant;
}

/** Manifest sections stored on the project; keys and shapes are identical to the manifest. */
export interface ProjectSettings {
  metadata: { version: string; tags: string[] };
  runtime: NonNullable<Manifest['runtime']>;
  auth: NonNullable<Manifest['auth']>;
  env: NonNullable<Manifest['env']>;
  security: NonNullable<Manifest['security']>;
  observability: NonNullable<Manifest['observability']>;
  deployment: NonNullable<Manifest['deployment']>;
  devFixtures: NonNullable<Manifest['devFixtures']>;
}

export interface ProjectDetail extends ProjectSummary {
  settings: ProjectSettings;
  version: number;
}

export type WizardDatabaseType = 'none' | 'postgres' | 'mysql' | 'mongodb' | 'redis';
export type WizardAuthMethod = 'none' | 'api_key' | 'oauth2';
export type DeploymentTarget = 'local' | 'docker' | 'docker-compose' | 'kubernetes';

export interface CreateProject {
  name: string;
  description?: string;
  domain?: string;
  language?: Language;
  organizationId?: UUID;
  templateId?: string;
  manifest?: Manifest;
  wizard?: {
    databaseType?: WizardDatabaseType;
    apiIntegration?: string;
    authMethod?: WizardAuthMethod;
    deploymentPreference?: DeploymentTarget;
    transports?: ('stdio' | 'streamable-http' | 'sse')[];
  };
}

export interface ProjectQuery extends PageQuery {
  organizationId?: UUID;
  q?: string;
  status?: ProjectStatus;
  language?: Language;
}

export interface UpdateProject {
  name?: string;
  description?: string;
  domain?: string;
  status?: ProjectStatus;
  language?: Language;
}

export interface ManifestResponse {
  manifest: Manifest;
  version: number;
}

export interface ValidationResult {
  valid: boolean;
  lint: LintReport;
  schemaErrors: { path: string; message: string }[];
}

export interface EnvRequirement {
  name: string;
  description: string;
  required: boolean;
  secret: boolean;
  default?: string | null;
  example?: string | null;
  source: string;
  satisfiedBy: 'credential' | 'environment' | 'default' | null;
  credentialId?: UUID;
}

// ---------------------------------------------------------------- Tools

export interface ToolApproval {
  status: ApprovalStatus;
  approvedBy?: UserRef;
  approvedAt?: Instant;
  note?: string;
}

export interface Tool {
  id: UUID;
  projectId: UUID;
  name: string;
  title?: string;
  description: string;
  enabled: boolean;
  operation: Operation;
  approval: ToolApproval;
  registered: boolean;
  handlerType: HandlerType;
  integrationKey?: string;
  spec: ToolSpec;
  version: string;
  revision: number;
  position: number;
  createdAt: Instant;
  updatedAt: Instant;
}

export interface ToolRevision {
  revision: number;
  spec: ToolSpec;
  changeNote?: string;
  createdBy?: UserRef;
  createdAt: Instant;
}

export interface ToolQuery {
  q?: string;
  enabled?: boolean;
  operation?: Operation;
}

// ---------------------------------------------------------------- Resources and prompts

export interface Resource {
  id: UUID;
  projectId: UUID;
  name: string;
  uri: string;
  title?: string;
  description: string;
  mimeType: string;
  enabled: boolean;
  spec: ResourceSpec;
  position: number;
  createdAt: Instant;
  updatedAt: Instant;
}

export interface Prompt {
  id: UUID;
  projectId: UUID;
  name: string;
  title?: string;
  description: string;
  enabled: boolean;
  spec: PromptSpec;
  position: number;
  createdAt: Instant;
  updatedAt: Instant;
}

// ---------------------------------------------------------------- Integrations

export type IntegrationStatus = 'UNVERIFIED' | 'OK' | 'ERROR';

export interface DbColumn {
  name: string;
  type: string;
  nullable: boolean;
  default?: string;
  primaryKey: boolean;
}

export interface DbTable {
  schema?: string;
  name: string;
  kind: 'table' | 'view' | 'collection';
  rowEstimate?: number;
  columns: DbColumn[];
  foreignKeys: { columns: string[]; refTable: string; refColumns: string[] }[];
}

export interface DbSnapshot {
  engine: string;
  database?: string;
  tables: DbTable[];
}

export interface Integration {
  id: UUID;
  projectId: UUID;
  key: string;
  type: IntegrationType;
  name: string;
  description?: string;
  readOnly: boolean;
  config: IntegrationSpec;
  status: IntegrationStatus;
  statusMessage?: string;
  lastTestedAt?: Instant;
  schemaSnapshot?: DbSnapshot;
  introspectedAt?: Instant;
  usedBy: { tools: string[]; resources: string[] };
  requiredEnv: EnvRequirement[];
  createdAt: Instant;
  updatedAt: Instant;
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  details?: Record<string, unknown>;
}

export interface ImportPreview {
  integration?: IntegrationSpec;
  tools: ToolSpec[];
  resources: ResourceSpec[];
  warnings: string[];
  info?: Record<string, unknown>;
}

export interface IntrospectionResult extends ImportPreview {
  snapshot: DbSnapshot;
}

export interface OpenApiImportRequest {
  url?: string;
  spec?: string;
  integrationKey?: string;
  baseUrl?: string;
  maxTools?: number;
}

export interface ApplyImportRequest {
  integration?: IntegrationSpec;
  tools?: ToolSpec[];
  resources?: ResourceSpec[];
}

export interface ApplyImportResponse {
  integration?: Integration;
  tools: Tool[];
  resources: Resource[];
}

// ---------------------------------------------------------------- Credentials and environments

export interface Credential {
  id: UUID;
  projectId?: UUID;
  environment?: string;
  name: string;
  envVar: string;
  provider: 'ENCRYPTED' | 'EXTERNAL';
  externalRef?: string;
  fingerprint?: string;
  last4?: string;
  createdAt: Instant;
  updatedAt: Instant;
  rotatedAt?: Instant;
}

export interface CreateCredential {
  name: string;
  envVar: string;
  value?: string;
  externalRef?: string;
  environment?: string;
}

export interface RotateCredential {
  value?: string;
  externalRef?: string;
  name?: string;
}

export interface ProjectEnvironment {
  id: UUID;
  name: string;
  variables: Record<string, string>;
  updatedAt: Instant;
}

// ---------------------------------------------------------------- Versions

export interface FileEntry {
  path: string;
  size: number;
  language?: string;
}

export interface ExcludedTool {
  name: string;
  reason: string;
}

export interface ServerVersion {
  id: UUID;
  projectId: UUID;
  versionNumber: number;
  semver: string;
  language: Language;
  manifestHash: string;
  status: VersionStatus;
  toolCount: number;
  fileCount: number;
  artifactSize: number;
  excludedTools: ExcludedTool[];
  lintSummary: { errors: number; warnings: number };
  changelog?: string;
  createdBy?: UserRef;
  createdAt: Instant;
  approvedBy?: UserRef;
  approvedAt?: Instant;
  approvalNote?: string;
}

export interface ServerVersionDetail extends ServerVersion {
  manifest: Manifest;
  lint: LintReport;
  files: FileEntry[];
}

export interface GeneratedFile {
  path: string;
  content: string;
  size: number;
  language?: string;
}

export interface GenerationSummary {
  language: Language;
  toolCount: number;
  resourceCount: number;
  promptCount: number;
  excludedTools: ExcludedTool[];
  fileCount: number;
  totalBytes: number;
  manifestHash: string;
}

export interface PreviewResult {
  files: GeneratedFile[];
  lint: LintReport;
  summary: GenerationSummary;
}

export type FileChange = 'added' | 'removed' | 'modified';

export interface VersionDiff {
  files: { path: string; change: FileChange; diff?: string }[];
}

// ---------------------------------------------------------------- Servers

export type ServerHealth = 'UNKNOWN' | 'HEALTHY' | 'UNHEALTHY';

export interface McpServer {
  id: UUID;
  projectId: UUID;
  environment: string;
  name: string;
  status: ServerStatus;
  health: ServerHealth;
  transport: string;
  currentVersion?: { id: UUID; versionNumber: number; semver: string; status: VersionStatus };
  endpointUrl?: string;
  startedAt?: Instant;
  stoppedAt?: Instant;
  lastHealthAt?: Instant;
  lastError?: string;
  uptimeSeconds?: number;
  isolation: 'container' | 'process';
}

export interface LogLine {
  ts: Instant;
  stream: 'stdout' | 'stderr' | 'system';
  message: string;
}

export type ClientId =
  'cursor' | 'claude-desktop' | 'claude-code' | 'vscode' | 'windsurf' | 'codex' | 'generic';

export interface ClientConfig {
  client: ClientId;
  title: string;
  format: 'json' | 'toml' | 'shell';
  fileName?: string;
  content: string;
  instructions: string[];
}

// ---------------------------------------------------------------- Playground

export interface PlaygroundSession {
  sessionId: string;
  target: { kind: 'managed' | 'remote'; serverId?: UUID; url: string; transport: string };
  serverInfo: { name: string; version: string; title?: string };
  protocolVersion: string;
  capabilities: Record<string, unknown>;
  instructions?: string;
  createdAt: Instant;
}

export type CreatePlaygroundSession =
  | { projectId?: UUID; serverId?: UUID }
  | { url: string; transport?: 'streamable-http' | 'sse'; headers?: Record<string, string> };

export interface McpTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

export interface McpResource {
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
}

export interface McpResourceTemplate {
  uriTemplate: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
}

export interface McpPrompt {
  name: string;
  title?: string;
  description?: string;
  arguments?: { name: string; description?: string; required?: boolean }[];
}

export interface Catalog {
  tools: McpTool[];
  resources: McpResource[];
  resourceTemplates: McpResourceTemplate[];
  prompts: McpPrompt[];
}

export interface ExecutionResult {
  ok: boolean;
  isError: boolean;
  durationMs: number;
  content: Record<string, unknown>[];
  structuredContent?: unknown;
  result?: unknown;
  error?: { code: string; message: string };
}

export interface TraceEvent {
  seq: number;
  ts: Instant;
  direction: 'outgoing' | 'incoming';
  kind: 'request' | 'response' | 'notification' | 'error';
  method?: string;
  id?: string | number;
  payload: unknown;
  durationMs?: number;
}

// ---------------------------------------------------------------- Deployments

export type DeploymentStatus =
  | 'PENDING'
  | 'BUILDING'
  | 'DEPLOYING'
  | 'RUNNING'
  | 'ARTIFACTS_READY'
  | 'FAILED'
  | 'STOPPED'
  | 'SUPERSEDED';

export interface Deployment {
  id: UUID;
  projectId: UUID;
  projectName?: string;
  serverId?: UUID;
  version: { id: UUID; versionNumber: number; semver: string };
  target: DeploymentTarget;
  environment: string;
  status: DeploymentStatus;
  imageRef?: string;
  endpointUrl?: string;
  config: { replicas?: number; namespace?: string; imageRepository?: string };
  error?: string;
  requestedBy?: UserRef;
  startedAt?: Instant;
  finishedAt?: Instant;
  createdAt: Instant;
}

export interface DeploymentDetail extends Deployment {
  log: string;
  artifacts: FileEntry[];
}

export interface CreateDeployment {
  versionId: UUID;
  target: DeploymentTarget;
  environment: string;
  replicas?: number;
  namespace?: string;
  imageRepository?: string;
}

export interface DeploymentQuery extends PageQuery {
  organizationId?: UUID;
  status?: DeploymentStatus;
}

// ---------------------------------------------------------------- Monitoring

export type Range = '1h' | '24h' | '7d' | '30d';
export type ExecutionStatus = 'SUCCESS' | 'ERROR' | 'DENIED' | 'TIMEOUT';
export type ExecutionSource = 'playground' | 'runtime' | 'telemetry' | 'test';

export interface ExecutionLog {
  id: number;
  projectId: UUID;
  serverId?: UUID;
  kind: 'tool' | 'resource' | 'prompt';
  target: string;
  status: ExecutionStatus;
  durationMs: number;
  errorCode?: string;
  errorMessage?: string;
  principal?: string;
  source: ExecutionSource;
  argumentsPreview?: Record<string, unknown>;
  traceId?: string;
  createdAt: Instant;
}

export interface ToolStats {
  target: string;
  kind: string;
  executions: number;
  errors: number;
  errorRate: number;
  avgDurationMs: number;
  p95DurationMs: number;
  lastExecutedAt?: Instant;
}

export interface MonitoringTotals {
  executions: number;
  errors: number;
  errorRate: number;
  avgDurationMs: number;
  p95DurationMs: number;
  authFailures: number;
}

export interface ProjectServerHealth {
  serverId: UUID;
  environment: string;
  status: ServerStatus;
  health: string;
  uptimeSeconds?: number;
  memoryMb?: number;
  cpuPercent?: number;
  lastHealthAt?: Instant;
}

export interface ProjectMonitoring {
  range: Range;
  totals: MonitoringTotals;
  series: SeriesPoint[];
  tools: ToolStats[];
  recentErrors: ExecutionLog[];
  servers: ProjectServerHealth[];
}

export interface MonitoringOverview extends Omit<ProjectMonitoring, 'servers' | 'tools'> {
  projects: {
    projectId: UUID;
    projectName: string;
    executions: number;
    errors: number;
    avgDurationMs: number;
    serverStatus: ServerStatus | null;
  }[];
  servers: {
    serverId: UUID;
    projectId: UUID;
    projectName: string;
    environment: string;
    status: ServerStatus;
    health: string;
    lastHealthAt?: Instant;
  }[];
}

export interface ExecutionQuery extends PageQuery {
  status?: ExecutionStatus;
  target?: string;
  source?: ExecutionSource;
}

// ---------------------------------------------------------------- AI

export type AiProviderId = 'openai' | 'anthropic' | 'gemini' | 'offline';

export interface AiProvider {
  id: AiProviderId;
  name: string;
  configured: boolean;
  defaultModel: string;
  models: string[];
}

export interface WorkflowStep {
  node: string;
  status: 'ok' | 'repaired' | 'failed' | 'skipped';
  detail: string;
}

export interface AiSpecRequest {
  description: string;
  language?: Language;
  provider?: AiProviderId;
  model?: string;
  projectId?: UUID;
}

export interface AiSpecResponse {
  manifest: Manifest;
  rationale: string;
  warnings: string[];
  lint: LintReport;
  provider: AiProviderId;
  model: string;
  steps: WorkflowStep[];
  generationId: UUID;
}

export type AssistTask =
  | 'chat'
  | 'explain'
  | 'generate_tool'
  | 'generate_schema'
  | 'suggest_integrations'
  | 'review'
  | 'find_bugs'
  | 'generate_tests'
  | 'explain_error'
  | 'improve_description'
  | 'security'
  | 'docs';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiAssistRequest {
  task: AssistTask;
  messages: ChatMessage[];
  projectId?: UUID;
  toolName?: string;
  context?: { code?: string; error?: string; schema?: unknown };
  provider?: AiProviderId;
  model?: string;
}

export interface AiAssistResponse {
  reply: string;
  data?: {
    tool?: ToolSpec;
    schema?: Record<string, unknown>;
    tests?: Record<string, unknown>[];
    suggestions?: Record<string, unknown>[];
    description?: string;
  };
  provider: AiProviderId;
  model: string;
  generationId: UUID;
}

export interface AiGeneration {
  id: UUID;
  projectId?: UUID;
  kind: string;
  provider: string;
  model: string;
  input: string;
  status: 'SUCCESS' | 'ERROR';
  durationMs: number;
  createdAt: Instant;
}

// ---------------------------------------------------------------- Templates

export type Difficulty = 'starter' | 'intermediate' | 'advanced';

export interface TemplateSummary {
  id: string;
  name: string;
  description: string;
  category: string;
  language: Language;
  tags: string[];
  toolCount: number;
  resourceCount: number;
  promptCount: number;
  integrations: string[];
  difficulty: Difficulty;
}

export interface TemplateDetail extends TemplateSummary {
  manifest: Manifest;
  readme: string;
}

// ---------------------------------------------------------------- Access

export type ApiKeyScope = 'projects:read' | 'projects:write' | 'servers:operate' | 'ingest' | '*';

export interface ApiKey {
  id: UUID;
  projectId?: UUID;
  name: string;
  prefix: string;
  scopes: string[];
  systemManaged: boolean;
  lastUsedAt?: Instant;
  expiresAt?: Instant;
  revokedAt?: Instant;
  createdBy?: UserRef;
  createdAt: Instant;
}

export interface ApiKeyCreated extends ApiKey {
  key: string;
}

export interface CreateApiKey {
  name: string;
  scopes: string[];
  expiresInDays?: number;
}

export interface ProjectPermission {
  userId: UUID;
  email: string;
  displayName: string;
  role: ProjectRole;
  grantedBy?: UserRef;
  createdAt: Instant;
}

export interface RepositoryLink {
  provider: 'github';
  repository: string;
  branch: string;
  directory: string;
  credentialId?: UUID;
  lastCommitSha?: string;
  lastPushedAt?: Instant;
}

export interface AuditEvent {
  id: number;
  organizationId?: UUID;
  projectId?: UUID;
  projectName?: string;
  actor: { id?: UUID; type: 'USER' | 'API_KEY' | 'SYSTEM'; label?: string };
  action: string;
  targetType?: string;
  targetId?: string;
  outcome: 'SUCCESS' | 'FAILURE' | 'DENIED';
  metadata: Record<string, unknown>;
  ipAddress?: string;
  createdAt: Instant;
}

export interface AuditQuery extends PageQuery {
  organizationId?: UUID;
  projectId?: UUID;
  action?: string;
  actorId?: UUID;
}

// ---------------------------------------------------------------- System

export interface SystemHealth {
  status: 'UP' | 'DEGRADED';
  components: Record<'database' | 'redis' | 'generator' | 'runtime', unknown>;
}

export interface SystemInfo {
  version: string;
  generator: { status: string; version?: string };
  runtime: { status: string; driver?: string; docker?: { available: boolean; version?: string } };
  ai: AiProvider[];
  features: { registration: boolean; privateNetworks: boolean };
}
