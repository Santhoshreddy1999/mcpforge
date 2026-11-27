import type { IntegrationSpec } from '../models/manifest';

export interface DerivedEnvVar {
  name: string;
  description: string;
  required: boolean;
  secret: boolean;
  example?: string;
  default?: string | null;
}

/**
 * Environment variables an integration reads, derived from its id exactly like the generator
 * (`generator/src/mcpforge_generator/manifest/env.py`). Used to show users which credentials
 * they will have to provide before anything is saved.
 */
export function integrationEnv(
  spec: Pick<IntegrationSpec, 'id' | 'name' | 'type'> & Partial<IntegrationSpec>,
): DerivedEnvVar[] {
  const prefix = (spec.id || 'integration').toUpperCase();
  const name = spec.name || spec.id;
  switch (spec.type) {
    case 'rest': {
      const rest = spec as Extract<IntegrationSpec, { type: 'rest' }>;
      const vars: DerivedEnvVar[] = [
        {
          name: `${prefix}_BASE_URL`,
          description: `Base URL for ${name}.`,
          required: false,
          secret: false,
          default: rest.baseUrl ?? null,
        },
      ];
      const auth = rest.auth?.type ?? 'none';
      const needed = !rest.auth?.optional;
      if (auth === 'bearer') {
        vars.push({
          name: `${prefix}_TOKEN`,
          description: `Bearer token for ${name}.`,
          required: needed,
          secret: true,
        });
      } else if (auth === 'api_key_header' || auth === 'api_key_query') {
        vars.push({
          name: `${prefix}_API_KEY`,
          description: `API key for ${name}.`,
          required: needed,
          secret: true,
        });
      } else if (auth === 'basic') {
        vars.push({
          name: `${prefix}_USERNAME`,
          description: `Username for ${name}.`,
          required: needed,
          secret: false,
        });
        vars.push({
          name: `${prefix}_PASSWORD`,
          description: `Password or API token for ${name}.`,
          required: needed,
          secret: true,
        });
      } else if (auth === 'oauth2_client_credentials') {
        vars.push({
          name: `${prefix}_CLIENT_ID`,
          description: `OAuth client id for ${name}.`,
          required: needed,
          secret: false,
        });
        vars.push({
          name: `${prefix}_CLIENT_SECRET`,
          description: `OAuth client secret for ${name}.`,
          required: needed,
          secret: true,
        });
        vars.push({
          name: `${prefix}_TOKEN_URL`,
          description: `OAuth token endpoint for ${name}.`,
          required: needed && !rest.auth?.tokenUrl,
          secret: false,
          default: rest.auth?.tokenUrl ?? null,
        });
      }
      return vars;
    }
    case 'postgres':
    case 'mysql': {
      const sql = spec as Extract<IntegrationSpec, { type: 'postgres' | 'mysql' }>;
      const scheme = spec.type === 'postgres' ? 'postgresql' : 'mysql';
      const port = spec.type === 'postgres' ? 5432 : 3306;
      const readOnly = sql.readOnly ?? true;
      return [
        {
          name: `${prefix}_DSN`,
          description: `Connection string for ${name}. Use a least-privilege${readOnly ? ' read-only' : ''} database user.`,
          required: true,
          secret: true,
          example: `${scheme}://app_readonly:change-me@localhost:${port}/app`,
        },
      ];
    }
    case 'mongodb':
      return [
        {
          name: `${prefix}_URI`,
          description: `MongoDB connection URI for ${name}.`,
          required: true,
          secret: true,
          example: 'mongodb://localhost:27017',
        },
      ];
    case 'redis':
      return [
        {
          name: `${prefix}_URL`,
          description: `Redis URL for ${name}.`,
          required: true,
          secret: true,
          example: 'redis://localhost:6379/0',
        },
      ];
    case 'filesystem': {
      const fs = spec as Extract<IntegrationSpec, { type: 'filesystem' }>;
      return [
        {
          name: `${prefix}_ROOT`,
          description: `Root directory exposed by ${name}. Access outside it is rejected.`,
          required: false,
          secret: false,
          default: fs.root ?? './data',
        },
      ];
    }
    case 'llm': {
      const llm = spec as Extract<IntegrationSpec, { type: 'llm' }>;
      const provider = llm.provider
        ? llm.provider[0].toUpperCase() + llm.provider.slice(1)
        : 'Provider';
      return [
        {
          name: `${prefix}_API_KEY`,
          description: `${provider} API key for ${name}.`,
          required: true,
          secret: true,
        },
        {
          name: `${prefix}_MODEL`,
          description: `Model used by ${name}.`,
          required: false,
          secret: false,
          default: llm.model ?? null,
        },
        {
          name: `${prefix}_BASE_URL`,
          description: `Optional API base URL override for ${name}.`,
          required: false,
          secret: false,
          default: llm.baseUrl ?? null,
        },
      ];
    }
    default:
      return [];
  }
}
