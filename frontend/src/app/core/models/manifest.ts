/**
 * The `mcpforge.dev/v1` manifest, mirroring `shared/schemas/mcpforge-manifest.schema.json`
 * (exported from `generator/src/mcpforge_generator/manifest/models.py`).
 */

export const MANIFEST_API_VERSION = 'mcpforge.dev/v1';

export type JsonType = 'string' | 'integer' | 'number' | 'boolean' | 'array' | 'object';
export type StringFormat = 'date' | 'date-time' | 'time' | 'email' | 'uri' | 'uuid';

/** The deliberately small JSON Schema (2020-12) subset supported by every generation target. */
export interface SchemaNode {
  type: JsonType;
  title?: string | null;
  description?: string | null;
  format?: StringFormat | null;
  enum?: (string | number)[] | null;
  default?: unknown;
  examples?: unknown[] | null;
  minLength?: number | null;
  maxLength?: number | null;
  pattern?: string | null;
  minimum?: number | null;
  maximum?: number | null;
  exclusiveMinimum?: number | null;
  exclusiveMaximum?: number | null;
  multipleOf?: number | null;
  items?: SchemaNode | null;
  minItems?: number | null;
  maxItems?: number | null;
  uniqueItems?: boolean | null;
  properties?: Record<string, SchemaNode> | null;
  required?: string[] | null;
  additionalProperties?: boolean | null;
}

export type Operation = 'read' | 'write' | 'destructive';
export type ApprovalStatus = 'not_required' | 'pending' | 'approved' | 'rejected';

export interface ApprovalSpec {
  status?: ApprovalStatus;
  approvedBy?: string | null;
  approvedAt?: string | null;
  note?: string | null;
}

export interface AccessPolicy {
  required?: boolean;
  scopes?: string[];
}

export interface ToolAnnotationsSpec {
  readOnlyHint?: boolean | null;
  destructiveHint?: boolean | null;
  idempotentHint?: boolean | null;
  openWorldHint?: boolean | null;
}

export interface ToolExample {
  description?: string | null;
  input?: Record<string, unknown>;
}

export interface ToolTestCase {
  name: string;
  input?: Record<string, unknown>;
  mock?: Record<string, unknown> | null;
  expectError?: boolean;
  expect?: Record<string, unknown> | null;
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface HttpHandler {
  type: 'http';
  integration: string;
  method?: HttpMethod;
  path?: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
  bodyMode?: 'json' | 'form';
  responsePath?: string | null;
  errorMessages?: Record<string, string>;
}

export type SqlMode = 'many' | 'one' | 'scalar' | 'execute';

export interface SqlHandler {
  type: 'sql';
  integration: string;
  statement: string;
  mode?: SqlMode;
  maxRows?: number;
}

export type MongoOperation =
  'find' | 'find_one' | 'count' | 'aggregate' | 'insert_one' | 'update_one' | 'delete_one';

export interface MongoHandler {
  type: 'mongo';
  integration: string;
  collection: string;
  operation?: MongoOperation;
  filter?: Record<string, unknown>;
  projection?: Record<string, 0 | 1> | null;
  sort?: Record<string, 1 | -1> | null;
  limit?: number | string | null;
  document?: Record<string, unknown> | null;
  update?: Record<string, unknown> | null;
  pipeline?: Record<string, unknown>[] | null;
}

export type RedisCommand =
  | 'get'
  | 'set'
  | 'delete'
  | 'exists'
  | 'incr'
  | 'expire'
  | 'ttl'
  | 'hget'
  | 'hset'
  | 'hgetall'
  | 'hdel'
  | 'lpush'
  | 'lrange'
  | 'sadd'
  | 'smembers'
  | 'scan';

export interface RedisHandler {
  type: 'redis';
  integration: string;
  command?: RedisCommand;
  key?: string;
  field?: string | null;
  value?: string | null;
  ttlSeconds?: number | null;
  start?: number;
  stop?: number;
  count?: number;
}

export type FilesystemOperation =
  'read_text' | 'write_text' | 'append_text' | 'list_dir' | 'stat' | 'search' | 'delete';

/** write_text / append_text: upsert creates or updates, create fails on existing files, replace on missing ones. */
export type FilesystemWriteMode = 'upsert' | 'create' | 'replace';

export interface FilesystemHandler {
  type: 'filesystem';
  integration: string;
  operation?: FilesystemOperation;
  path?: string;
  content?: string | null;
  query?: string | null;
  maxResults?: number;
  writeMode?: FilesystemWriteMode;
}

export interface LlmHandler {
  type: 'llm';
  integration: string;
  system?: string | null;
  prompt: string;
  maxTokens?: number;
  temperature?: number;
  responseFormat?: 'text' | 'json';
}

export interface StaticHandler {
  type: 'static';
  value?: unknown;
}

export interface CodeHandler {
  type: 'code';
  language: 'python' | 'typescript';
  source: string;
  status?: 'complete' | 'scaffold';
}

export type HandlerSpec =
  | HttpHandler
  | SqlHandler
  | MongoHandler
  | RedisHandler
  | FilesystemHandler
  | LlmHandler
  | StaticHandler
  | CodeHandler;

export type HandlerType = HandlerSpec['type'];

export interface ToolSpec {
  name: string;
  title?: string | null;
  description: string;
  enabled?: boolean;
  operation?: Operation;
  approval?: ApprovalSpec;
  input?: SchemaNode;
  output?: SchemaNode | null;
  handler: HandlerSpec;
  timeoutSeconds?: number;
  access?: AccessPolicy;
  annotations?: ToolAnnotationsSpec | null;
  dependsOn?: string[];
  tags?: string[];
  examples?: ToolExample[];
  tests?: ToolTestCase[];
  version?: string;
}

export type ResourceParameterType = 'string' | 'integer' | 'number' | 'boolean';

export interface ResourceSpec {
  uri: string;
  name: string;
  title?: string | null;
  description?: string;
  mimeType?: string;
  enabled?: boolean;
  parameterTypes?: Record<string, ResourceParameterType>;
  handler: HandlerSpec;
  access?: AccessPolicy;
}

export interface PromptArgument {
  name: string;
  description?: string | null;
  required?: boolean;
}

export interface PromptMessage {
  role?: 'user' | 'assistant';
  content: string;
}

export interface PromptSpec {
  name: string;
  title?: string | null;
  description?: string;
  enabled?: boolean;
  arguments?: PromptArgument[];
  messages: PromptMessage[];
}

export type RestAuthType =
  'none' | 'bearer' | 'api_key_header' | 'api_key_query' | 'basic' | 'oauth2_client_credentials';

export interface RestAuth {
  type?: RestAuthType;
  headerName?: string | null;
  queryParam?: string | null;
  scheme?: string | null;
  tokenUrl?: string | null;
  scopes?: string[];
  optional?: boolean;
}

export type RestPreset =
  'generic' | 'openapi' | 'github' | 'gitlab' | 'jira' | 'slack' | 'internal';

interface IntegrationBase {
  id: string;
  name: string;
  description?: string | null;
}

export interface RestIntegration extends IntegrationBase {
  type: 'rest';
  preset?: RestPreset;
  baseUrl: string;
  auth?: RestAuth;
  headers?: Record<string, string>;
  timeoutSeconds?: number;
  maxRetries?: number;
  maxResponseBytes?: number;
  allowedHosts?: string[];
  allowPrivateNetwork?: boolean;
  verifyTls?: boolean;
  openapi?: { title?: string | null; version?: string | null; sourceUrl?: string | null } | null;
}

export interface SqlIntegration extends IntegrationBase {
  type: 'postgres' | 'mysql';
  readOnly?: boolean;
  poolMin?: number;
  poolMax?: number;
  statementTimeoutMs?: number;
  defaultSchema?: string | null;
}

export interface MongoIntegration extends IntegrationBase {
  type: 'mongodb';
  database: string;
  readOnly?: boolean;
}

export interface RedisIntegration extends IntegrationBase {
  type: 'redis';
  keyPrefix?: string;
  readOnly?: boolean;
}

export interface FilesystemIntegration extends IntegrationBase {
  type: 'filesystem';
  root?: string;
  readOnly?: boolean;
  maxFileBytes?: number;
  allowedExtensions?: string[];
}

export interface LlmIntegration extends IntegrationBase {
  type: 'llm';
  provider: 'openai' | 'anthropic' | 'gemini';
  model: string;
  baseUrl?: string | null;
  timeoutSeconds?: number;
}

export type IntegrationSpec =
  | RestIntegration
  | SqlIntegration
  | MongoIntegration
  | RedisIntegration
  | FilesystemIntegration
  | LlmIntegration;

export type IntegrationType = IntegrationSpec['type'];

export type Transport = 'stdio' | 'streamable-http' | 'sse';
export type Language = 'python' | 'typescript';

export interface RuntimeSpec {
  language?: Language;
  transports?: Transport[];
  http?: {
    host?: string;
    port?: number;
    path?: string;
    stateless?: boolean;
    jsonResponse?: boolean;
  };
}

export type JwtAlgorithm = 'RS256' | 'RS384' | 'RS512' | 'ES256' | 'ES384' | 'PS256';

export interface AuthSpec {
  type?: 'none' | 'api_key' | 'oauth2';
  apiKey?: { header?: 'authorization' | 'x-api-key' } | null;
  oauth2?: {
    issuerUrl: string;
    jwksUrl: string;
    audience?: string | null;
    algorithms?: JwtAlgorithm[];
    requiredScopes?: string[];
    resourceServerUrl?: string | null;
  } | null;
  localScopes?: string[];
}

export interface EnvVarSpec {
  name: string;
  description?: string;
  required?: boolean;
  secret?: boolean;
  default?: string | null;
  example?: string | null;
}

export interface SecuritySpec {
  allowedHosts?: string[];
  allowPrivateNetworks?: boolean;
  maxRequestBytes?: number;
  rateLimit?: { requestsPerMinute?: number; burst?: number } | null;
  trustedHosts?: string[];
  corsOrigins?: string[];
}

export type LogLevel = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR';

export interface ObservabilitySpec {
  metrics?: boolean;
  logLevel?: LogLevel;
  logFormat?: 'json' | 'text';
  telemetry?: { enabled?: boolean };
}

export type DeploymentTargetSpec = 'local' | 'docker' | 'docker-compose' | 'kubernetes';

export interface DeploymentSpec {
  target?: DeploymentTargetSpec;
  imageRepository?: string | null;
  replicas?: number;
  resources?: {
    cpuRequest?: string;
    memoryRequest?: string;
    cpuLimit?: string;
    memoryLimit?: string;
  };
  kubernetes?: {
    namespace?: string;
    serviceType?: 'ClusterIP' | 'NodePort' | 'LoadBalancer';
    ingressHost?: string | null;
    ingressTlsSecret?: string | null;
  };
  environments?: Record<
    string,
    { env?: Record<string, string>; replicas?: number | null; logLevel?: LogLevel | null }
  >;
}

export type RedisScalar = string | number;
export type RedisFixture = RedisScalar | RedisScalar[] | Record<string, RedisScalar>;

export interface DevFixtures {
  sql?: Record<string, string>;
  mongo?: Record<string, Record<string, Record<string, unknown>[]>>;
  redis?: Record<string, Record<string, RedisFixture>>;
  files?: Record<string, Record<string, string>>;
}

export interface ManifestMetadata {
  name: string;
  displayName: string;
  description?: string;
  version?: string;
  domain?: string | null;
  tags?: string[];
}

export interface Manifest {
  apiVersion?: typeof MANIFEST_API_VERSION;
  kind?: 'MCPServer';
  metadata: ManifestMetadata;
  runtime?: RuntimeSpec;
  auth?: AuthSpec;
  integrations?: IntegrationSpec[];
  tools?: ToolSpec[];
  resources?: ResourceSpec[];
  prompts?: PromptSpec[];
  env?: EnvVarSpec[];
  security?: SecuritySpec;
  observability?: ObservabilitySpec;
  deployment?: DeploymentSpec;
  devFixtures?: DevFixtures;
}

export const IDENTIFIER_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
export const SLUG_PATTERN = /^[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
export const ENV_NAME_PATTERN = /^[A-Z][A-Z0-9_]{0,99}$/;
export const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
export const PROPERTY_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
export const SCOPE_PATTERN = /^[A-Za-z0-9_.:*-]{1,100}$/;

export function requiresApproval(operation: Operation | undefined): boolean {
  return operation === 'write' || operation === 'destructive';
}
