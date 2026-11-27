import type {
  IntegrationSpec,
  IntegrationType,
  RestIntegration,
  RestPreset,
} from '../../core/models/manifest';
import type { IconName } from '../../shared/ui/icon/icons';

export interface IntegrationKind {
  type: IntegrationType;
  label: string;
  icon: IconName;
  description: string;
  database: boolean;
}

export const INTEGRATION_KINDS: IntegrationKind[] = [
  {
    type: 'rest',
    label: 'REST API',
    icon: 'globe',
    description: 'Any HTTP/JSON API: SaaS products or your own services.',
    database: false,
  },
  {
    type: 'postgres',
    label: 'PostgreSQL',
    icon: 'database',
    description: 'Query tables and views with parameterised SQL.',
    database: true,
  },
  {
    type: 'mysql',
    label: 'MySQL',
    icon: 'database',
    description: 'Query MySQL or MariaDB with parameterised SQL.',
    database: true,
  },
  {
    type: 'mongodb',
    label: 'MongoDB',
    icon: 'boxes',
    description: 'Find, aggregate and update documents.',
    database: true,
  },
  {
    type: 'redis',
    label: 'Redis',
    icon: 'layers',
    description: 'Keys, hashes, lists and sets — caches and queues.',
    database: true,
  },
  {
    type: 'filesystem',
    label: 'File system',
    icon: 'folder-open',
    description: 'Read and search files below a root folder.',
    database: false,
  },
  {
    type: 'llm',
    label: 'LLM',
    icon: 'brain',
    description: 'OpenAI, Anthropic or Gemini models for summarising and drafting.',
    database: false,
  },
];

export function integrationKind(type: IntegrationType): IntegrationKind {
  return INTEGRATION_KINDS.find((k) => k.type === type) ?? INTEGRATION_KINDS[0];
}

/** Database-like integrations start read-only; turning that off requires a project admin. */
export function supportsReadOnly(type: IntegrationType): boolean {
  return type !== 'rest' && type !== 'llm';
}

export interface RestPresetInfo {
  preset: RestPreset;
  label: string;
  description: string;
  spec: Omit<RestIntegration, 'type'>;
}

export const REST_PRESETS: RestPresetInfo[] = [
  {
    preset: 'generic',
    label: 'Generic REST API',
    description: 'Start from scratch with any base URL and auth scheme.',
    spec: {
      id: 'api',
      name: 'REST API',
      baseUrl: 'https://api.example.com',
      auth: { type: 'bearer' },
    },
  },
  {
    preset: 'github',
    label: 'GitHub',
    description: 'Issues, pull requests and repositories via api.github.com.',
    spec: {
      id: 'github',
      name: 'GitHub',
      preset: 'github',
      baseUrl: 'https://api.github.com',
      auth: { type: 'bearer' },
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    },
  },
  {
    preset: 'gitlab',
    label: 'GitLab',
    description: 'Projects, merge requests and pipelines (GitLab.com or self-managed).',
    spec: {
      id: 'gitlab',
      name: 'GitLab',
      preset: 'gitlab',
      baseUrl: 'https://gitlab.com/api/v4',
      auth: { type: 'api_key_header', headerName: 'PRIVATE-TOKEN' },
    },
  },
  {
    preset: 'jira',
    label: 'Jira',
    description: 'Jira Cloud issues and projects with an e-mail + API token.',
    spec: {
      id: 'jira',
      name: 'Jira',
      preset: 'jira',
      baseUrl: 'https://your-site.atlassian.net/rest/api/3',
      auth: { type: 'basic' },
    },
  },
  {
    preset: 'slack',
    label: 'Slack',
    description: 'Post messages and read channels with a bot token.',
    spec: {
      id: 'slack',
      name: 'Slack',
      preset: 'slack',
      baseUrl: 'https://slack.com/api',
      auth: { type: 'bearer' },
    },
  },
  {
    preset: 'internal',
    label: 'Internal service',
    description: 'A service on your private network, e.g. an internal admin API.',
    spec: {
      id: 'internal_api',
      name: 'Internal API',
      preset: 'internal',
      baseUrl: 'http://internal-api.local:8080',
      auth: { type: 'bearer' },
      allowPrivateNetwork: true,
    },
  },
];

export function newIntegrationSpec(
  type: IntegrationType,
  preset: RestPreset = 'generic',
): IntegrationSpec {
  switch (type) {
    case 'rest': {
      const info = REST_PRESETS.find((p) => p.preset === preset) ?? REST_PRESETS[0];
      return { type: 'rest', ...structuredClone(info.spec) };
    }
    case 'postgres':
      return { type, id: 'db', name: 'PostgreSQL database', readOnly: true };
    case 'mysql':
      return { type, id: 'db', name: 'MySQL database', readOnly: true };
    case 'mongodb':
      return { type, id: 'mongo', name: 'MongoDB', database: 'app', readOnly: true };
    case 'redis':
      return { type, id: 'cache', name: 'Redis', keyPrefix: '', readOnly: true };
    case 'filesystem':
      return { type, id: 'files', name: 'Files', root: './data', readOnly: true };
    case 'llm':
      return { type, id: 'llm', name: 'Language model', provider: 'openai', model: 'gpt-4.1-mini' };
  }
}
