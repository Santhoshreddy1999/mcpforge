import { Component, computed, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ToolsApi } from '../../../core/api/tools.api';
import type { ProjectSettings } from '../../../core/models/api';
import type { AuthSpec, JwtAlgorithm, LogLevel, Transport } from '../../../core/models/manifest';
import { projectCapabilities } from '../../../core/util/roles';
import { type HasUnsavedChanges, warnOnUnload } from '../../../shared/unsaved-changes';
import { BadgeComponent } from '../../../shared/ui/badge';
import { CalloutComponent, CardComponent } from '../../../shared/ui/card';
import { CheckboxComponent, SwitchComponent } from '../../../shared/ui/form/checkbox';
import { InputComponent } from '../../../shared/ui/form/input';
import { RadioGroupComponent, type RadioOption } from '../../../shared/ui/form/radio-group';
import { SelectComponent, type SelectOption } from '../../../shared/ui/form/select';
import { TagInputComponent } from '../../../shared/ui/form/tag-input';
import { SkeletonComponent } from '../../../shared/ui/misc';
import { SegmentedComponent, type SegmentOption } from '../../../shared/ui/tabs';
import { SaveBarComponent } from '../save-bar';
import { settingsDraft } from '../settings-draft';

type AuthType = NonNullable<AuthSpec['type']>;
type OAuth2 = NonNullable<AuthSpec['oauth2']>;

const AUTH_OPTIONS: RadioOption<AuthType>[] = [
  {
    value: 'none',
    label: 'No authentication',
    icon: 'lock-keyhole',
    description: 'Fine for stdio, where the client launches the server on your machine.',
  },
  {
    value: 'api_key',
    label: 'API keys',
    icon: 'key-round',
    description: 'Clients send a shared key. Simple and works with every MCP client.',
  },
  {
    value: 'oauth2',
    label: 'OAuth 2.1',
    icon: 'shield-check',
    description: 'Validate access tokens from your identity provider; scopes gate tools.',
  },
];
const TRANSPORTS: { value: Transport; label: string; description: string }[] = [
  {
    value: 'stdio',
    label: 'stdio',
    description:
      'Desktop clients (Claude Desktop, Cursor, VS Code) launch the server as a local process.',
  },
  {
    value: 'streamable-http',
    label: 'Streamable HTTP',
    description:
      'Remote clients connect over HTTP. Required for sandbox runs, the playground and deployments.',
  },
  {
    value: 'sse',
    label: 'HTTP + SSE (legacy)',
    description:
      'The older 2024-11-05 transport for clients that don’t support Streamable HTTP yet.',
  },
];
const ALGORITHMS: JwtAlgorithm[] = ['RS256', 'RS384', 'RS512', 'ES256', 'ES384', 'PS256'];
const LOG_LEVELS: SelectOption<LogLevel>[] = (['DEBUG', 'INFO', 'WARNING', 'ERROR'] as const).map(
  (l) => ({ value: l, label: l }),
);
const LOG_FORMATS: SegmentOption<'json' | 'text'>[] = [
  { value: 'json', label: 'JSON' },
  { value: 'text', label: 'Text' },
];
const API_KEY_HEADERS: SelectOption<'authorization' | 'x-api-key'>[] = [
  { value: 'authorization', label: 'Authorization: Bearer <key>' },
  { value: 'x-api-key', label: 'X-API-Key: <key>' },
];

function num(text: string, fallback: number): number {
  const n = Number(text);
  return text.trim() && Number.isFinite(n) ? n : fallback;
}

@Component({
  selector: 'mf-builder-security-tab',
  imports: [
    BadgeComponent,
    CalloutComponent,
    CardComponent,
    CheckboxComponent,
    SwitchComponent,
    InputComponent,
    RadioGroupComponent,
    SelectComponent,
    TagInputComponent,
    SkeletonComponent,
    SegmentedComponent,
    SaveBarComponent,
  ],
  host: { '(window:beforeunload)': 'onBeforeUnload($event)' },
  template: `
    @if (state.draft(); as s) {
      <fieldset class="min-w-0 space-y-4" [disabled]="!canEdit()">
        <mf-card
          title="Client authentication"
          icon="shield"
          description="How MCP clients prove who they are when they connect over HTTP. stdio connections are trusted because the user launches the server."
        >
          <mf-radio-group
            variant="cards"
            [columns]="3"
            ariaLabel="Authentication method"
            [options]="authOptions"
            [value]="s.auth.type ?? 'none'"
            (valueChange)="setAuthType($event)"
          />

          @switch (s.auth.type) {
            @case ('api_key') {
              <div class="mt-5 grid gap-4 sm:grid-cols-2">
                <mf-select
                  label="Key header"
                  [options]="apiKeyHeaders"
                  [value]="s.auth.apiKey?.header ?? 'authorization'"
                  (valueChange)="patchAuth({ apiKey: { header: $event || 'authorization' } })"
                />
              </div>
              <mf-callout tone="info" class="mt-4" title="Where keys come from">
                The server reads accepted keys from <code class="font-mono">MCP_API_KEYS</code>,
                separated by “;”. Each entry is a key (all scopes) or
                <code class="font-mono">key=scope1,scope2</code>; prefix a SHA-256 hex digest with
                <code class="font-mono">sha256:</code> to avoid storing plaintext keys. Add it on
                the Environment & Secrets tab.
              </mf-callout>
            }
            @case ('oauth2') {
              @let o = oauth();
              <div class="mt-5 grid gap-4 sm:grid-cols-2">
                <mf-input
                  label="Issuer URL"
                  type="url"
                  [mono]="true"
                  [required]="true"
                  [value]="o.issuerUrl"
                  (valueChange)="patchOAuth({ issuerUrl: $event })"
                  [error]="oauthErrors().issuerUrl"
                  placeholder="https://auth.example.com/realms/acme"
                />
                <mf-input
                  label="JWKS URL"
                  type="url"
                  [mono]="true"
                  [required]="true"
                  [value]="o.jwksUrl"
                  (valueChange)="patchOAuth({ jwksUrl: $event })"
                  [error]="oauthErrors().jwksUrl"
                  placeholder="https://auth.example.com/.well-known/jwks.json"
                />
                <mf-input
                  label="Audience"
                  [optional]="true"
                  [mono]="true"
                  [value]="o.audience ?? ''"
                  (valueChange)="patchOAuth({ audience: $event || null })"
                  placeholder="mcp://bike-manager"
                />
                <mf-input
                  label="Resource server URL"
                  [optional]="true"
                  type="url"
                  [mono]="true"
                  [value]="o.resourceServerUrl ?? ''"
                  (valueChange)="patchOAuth({ resourceServerUrl: $event || null })"
                  placeholder="https://mcp.example.com/mcp"
                  hint="Public URL of this server, advertised to clients (RFC 9728)."
                />
              </div>
              <fieldset class="mt-4">
                <legend class="mf-label mb-2">Accepted signing algorithms</legend>
                <div class="flex flex-wrap gap-x-5 gap-y-2">
                  @for (alg of algorithms; track alg) {
                    <mf-checkbox
                      [checked]="(o.algorithms ?? ['RS256']).includes(alg)"
                      (checkedChange)="toggleAlgorithm(alg, $event)"
                      ><span class="font-mono text-xs">{{ alg }}</span></mf-checkbox
                    >
                  }
                </div>
              </fieldset>
              <mf-tag-input
                class="mt-4 block"
                label="Required scopes"
                [optional]="true"
                [mono]="true"
                [value]="o.requiredScopes ?? []"
                (valueChange)="patchOAuth({ requiredScopes: $event })"
                placeholder="mcp:access"
                hint="Every token must carry these. Tool-level scopes are checked per call."
              />
            }
          }

          <mf-tag-input
            class="mt-5 block"
            label="Scopes granted on stdio"
            [optional]="true"
            [mono]="true"
            [value]="s.auth.localScopes ?? []"
            (valueChange)="patchAuth({ localScopes: $event })"
            placeholder="bikes:read"
            hint="The local user who launches the server gets these scopes."
          />
          @if (toolScopes().length) {
            <p class="mt-3 text-xs text-fg-muted">
              Scopes your tools require:
              @for (scope of toolScopes(); track scope) {
                <mf-badge [mono]="true" class="mr-1">{{ scope }}</mf-badge>
              }
            </p>
          }
          @if (openOverHttp()) {
            <mf-callout tone="warning" class="mt-4" data-testid="no-auth-warning"
              >This server accepts HTTP connections without authentication. Anyone who can reach its
              port can call every tool.</mf-callout
            >
          }
        </mf-card>

        <mf-card
          title="Transports"
          icon="cable"
          description="How clients connect. Generated servers can serve several; the client configuration picks one."
        >
          <div class="space-y-3">
            @for (t of transports; track t.value) {
              <mf-checkbox
                [checked]="(s.runtime.transports ?? []).includes(t.value)"
                [disabled]="t.value === 'sse' && typescript()"
                [description]="
                  t.value === 'sse' && typescript()
                    ? 'Not available for TypeScript servers — they support Streamable HTTP and stdio.'
                    : t.description
                "
                (checkedChange)="toggleTransport(t.value, $event)"
              >
                {{ t.label }}
              </mf-checkbox>
            }
          </div>
          @if (!(s.runtime.transports ?? []).length) {
            <p class="mf-field-error mt-2">Choose at least one transport.</p>
          }
          @if (hasHttp()) {
            <div class="mt-5 grid gap-4 border-t border-line pt-5 sm:grid-cols-3">
              <mf-input
                label="Bind address"
                [mono]="true"
                [value]="s.runtime.http?.host ?? '127.0.0.1'"
                (valueChange)="patchHttp({ host: $event })"
                hint="For local runs; container images bind 0.0.0.0."
              />
              <mf-input
                label="Port"
                type="number"
                [min]="1"
                [max]="65535"
                [value]="String(s.runtime.http?.port ?? 8000)"
                (valueChange)="patchHttp({ port: toNumber($event, 8000) })"
                [error]="httpErrors().port"
              />
              <mf-input
                label="Path"
                [mono]="true"
                [value]="s.runtime.http?.path ?? '/mcp'"
                (valueChange)="patchHttp({ path: $event })"
                [error]="httpErrors().path"
              />
            </div>
            <div class="mt-4 grid gap-3 sm:grid-cols-2">
              <mf-switch
                [checked]="s.runtime.http?.stateless ?? true"
                (checkedChange)="patchHttp({ stateless: $event })"
                description="No session affinity needed — scales horizontally behind a load balancer."
                >Stateless sessions</mf-switch
              >
              <mf-switch
                [checked]="s.runtime.http?.jsonResponse ?? false"
                (checkedChange)="patchHttp({ jsonResponse: $event })"
                description="Answer with plain JSON instead of an SSE stream when possible."
                >JSON responses</mf-switch
              >
            </div>
          }
        </mf-card>

        <mf-card
          title="Limits"
          icon="gauge"
          description="Protect the server and the systems behind it from oversized or runaway requests."
        >
          <div class="grid gap-4 sm:grid-cols-3">
            <mf-input
              label="Max request size (KB)"
              type="number"
              [min]="1"
              [max]="65536"
              [value]="String(Math.round((s.security.maxRequestBytes ?? 1048576) / 1024))"
              (valueChange)="patchSecurity({ maxRequestBytes: toNumber($event, 1024) * 1024 })"
            />
          </div>
          <div class="mt-4">
            <mf-switch
              [checked]="!!s.security.rateLimit"
              (checkedChange)="setRateLimit($event)"
              description="Per-client token bucket on HTTP transports."
              >Rate limiting</mf-switch
            >
            @if (s.security.rateLimit; as rl) {
              <div class="mt-3 grid gap-4 sm:grid-cols-3">
                <mf-input
                  label="Requests per minute"
                  type="number"
                  [min]="1"
                  [value]="String(rl.requestsPerMinute ?? 120)"
                  (valueChange)="patchRateLimit({ requestsPerMinute: toNumber($event, 120) })"
                />
                <mf-input
                  label="Burst"
                  type="number"
                  [min]="1"
                  [value]="String(rl.burst ?? 30)"
                  (valueChange)="patchRateLimit({ burst: toNumber($event, 30) })"
                />
              </div>
            }
          </div>
        </mf-card>

        <mf-card
          title="Network"
          icon="network"
          description="Egress rules for integrations and Host/Origin checks for HTTP transports."
        >
          <div class="space-y-4">
            <mf-tag-input
              label="Extra allowed egress hosts"
              [optional]="true"
              [mono]="true"
              [value]="s.security.allowedHosts ?? []"
              (valueChange)="patchSecurity({ allowedHosts: $event })"
              placeholder="api.partner.com"
              hint="Integration base URL hosts are always allowed."
            />
            <mf-switch
              [checked]="!!s.security.allowPrivateNetworks"
              (checkedChange)="patchSecurity({ allowPrivateNetworks: $event })"
              description="Allow calls to private, loopback and link-local addresses from every integration."
              >Allow private networks</mf-switch
            >
            @if (s.security.allowPrivateNetworks) {
              <mf-callout tone="warning"
                >Tools could be used to reach internal services. Prefer allowing private networks on
                the individual integration that needs it.</mf-callout
              >
            }
            <mf-tag-input
              label="Trusted Host headers"
              [optional]="true"
              [mono]="true"
              [value]="s.security.trustedHosts ?? []"
              (valueChange)="patchSecurity({ trustedHosts: $event })"
              placeholder="mcp.example.com"
              hint="Protects HTTP transports against DNS rebinding. Leave empty to accept localhost only."
            />
            <mf-tag-input
              label="CORS origins"
              [optional]="true"
              [mono]="true"
              [value]="s.security.corsOrigins ?? []"
              (valueChange)="patchSecurity({ corsOrigins: $event })"
              placeholder="https://app.example.com"
              hint="Only needed for browser-based MCP clients."
            />
          </div>
        </mf-card>

        <mf-card title="Logging & metrics" icon="activity">
          <div class="grid gap-4 sm:grid-cols-2">
            <mf-select
              label="Log level"
              [options]="logLevels"
              [value]="s.observability.logLevel ?? 'INFO'"
              (valueChange)="patchObservability({ logLevel: $event || 'INFO' })"
            />
            <div>
              <span class="mf-label mb-1.5 block">Log format</span>
              <mf-segmented
                [options]="logFormats"
                [value]="s.observability.logFormat ?? 'json'"
                (valueChange)="patchObservability({ logFormat: $event })"
                label="Log format"
              />
            </div>
          </div>
          <div class="mt-4 space-y-3">
            <mf-switch
              [checked]="s.observability.metrics ?? true"
              (checkedChange)="patchObservability({ metrics: $event })"
              description="Prometheus metrics at /metrics — call counts, latency and errors per tool."
              >Expose metrics</mf-switch
            >
            <mf-switch
              [checked]="s.observability.telemetry?.enabled ?? true"
              (checkedChange)="patchObservability({ telemetry: { enabled: $event } })"
              description="Servers running outside MCPForge report call metadata (never arguments or results) to Monitoring once MCPFORGE_TELEMETRY_URL and MCPFORGE_API_KEY are set."
              >Execution telemetry</mf-switch
            >
          </div>
          <p class="mt-4 text-xs text-fg-subtle">
            Arguments and results are redacted in logs and traces for keys that look like secrets
            (password, token, api_key…).
          </p>
        </mf-card>
      </fieldset>
      <mf-save-bar
        [state]="state"
        [invalid]="invalid()"
        [canSave]="canEdit()"
        (saved)="state.save('Security settings saved')"
      />
    } @else {
      <div class="space-y-4">
        @for (i of [1, 2, 3]; track i) {
          <div class="mf-card space-y-3 p-5">
            <mf-skeleton class="h-5 w-48" /><mf-skeleton class="h-16 w-full" />
          </div>
        }
      </div>
    }
  `,
})
export class BuilderSecurityTab implements HasUnsavedChanges {
  private readonly toolsApi = inject(ToolsApi);
  readonly projectId = input.required<string>();

  protected readonly state = settingsDraft(this.projectId);
  protected readonly String = String;
  protected readonly Math = Math;
  protected readonly toNumber = num;
  protected readonly authOptions = AUTH_OPTIONS;
  protected readonly transports = TRANSPORTS;
  protected readonly algorithms = ALGORITHMS;
  protected readonly logLevels = LOG_LEVELS;
  protected readonly logFormats = LOG_FORMATS;
  protected readonly apiKeyHeaders = API_KEY_HEADERS;

  protected readonly canEdit = computed(
    () => projectCapabilities(this.state.project()?.myRole).canEdit,
  );
  protected readonly typescript = computed(() => this.state.project()?.language === 'typescript');
  private readonly tools = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.toolsApi.list(params),
    defaultValue: [],
  });
  protected readonly toolScopes = computed(() => {
    const tools = this.tools.hasValue() ? this.tools.value() : [];
    return [...new Set(tools.flatMap((t) => t.spec.access?.scopes ?? []))].sort();
  });

  protected readonly oauth = computed<OAuth2>(
    () => this.state.draft()?.auth.oauth2 ?? { issuerUrl: '', jwksUrl: '', algorithms: ['RS256'] },
  );
  protected readonly hasHttp = computed(() =>
    (this.state.draft()?.runtime.transports ?? []).some((t) => t !== 'stdio'),
  );
  protected readonly openOverHttp = computed(
    () => this.hasHttp() && (this.state.draft()?.auth.type ?? 'none') === 'none',
  );

  protected readonly oauthErrors = computed(() => {
    const s = this.state.draft();
    const out: { issuerUrl?: string; jwksUrl?: string } = {};
    if (s?.auth.type !== 'oauth2') return out;
    const o = this.oauth();
    if (!/^https?:\/\/\S+$/.test(o.issuerUrl))
      out.issuerUrl = 'Enter the issuer URL of your authorization server.';
    if (!/^https?:\/\/\S+$/.test(o.jwksUrl))
      out.jwksUrl = 'Enter the JWKS endpoint, usually …/.well-known/jwks.json.';
    return out;
  });
  protected readonly httpErrors = computed(() => {
    const http = this.state.draft()?.runtime.http;
    const out: { port?: string; path?: string } = {};
    const port = http?.port ?? 8000;
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      out.port = 'Use a port between 1 and 65535.';
    if (!/^\/[A-Za-z0-9/_-]*$/.test(http?.path ?? '/mcp'))
      out.path = 'Start with “/”; letters, digits, “-”, “_” and “/” only.';
    return out;
  });
  protected readonly invalid = computed(() => {
    const s = this.state.draft();
    if (!s) return null;
    if (!(s.runtime.transports ?? []).length) return 'Choose at least one transport.';
    if (Object.keys(this.oauthErrors()).length) return 'Complete the OAuth settings.';
    if (this.hasHttp() && Object.keys(this.httpErrors()).length) return 'Fix the HTTP settings.';
    return null;
  });

  hasUnsavedChanges(): boolean {
    return this.state.dirty();
  }

  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    warnOnUnload(event, this.hasUnsavedChanges());
  }

  private patch<K extends keyof ProjectSettings>(
    key: K,
    changes: Partial<ProjectSettings[K]>,
  ): void {
    this.state.update((s) => ({ ...s, [key]: { ...s[key], ...changes } }) as ProjectSettings);
  }

  protected setAuthType(type: AuthType | null): void {
    const t = type ?? 'none';
    this.state.update((s) => ({
      ...s,
      auth: {
        ...s.auth,
        type: t,
        apiKey: t === 'api_key' ? (s.auth.apiKey ?? { header: 'authorization' }) : null,
        oauth2:
          t === 'oauth2'
            ? (s.auth.oauth2 ?? {
                issuerUrl: '',
                jwksUrl: '',
                algorithms: ['RS256'],
                requiredScopes: [],
              })
            : null,
      },
    }));
  }

  protected patchAuth(changes: Partial<AuthSpec>): void {
    this.patch('auth', changes);
  }

  protected patchOAuth(changes: Partial<OAuth2>): void {
    this.patch('auth', { oauth2: { ...this.oauth(), ...changes } });
  }

  protected toggleAlgorithm(alg: JwtAlgorithm, on: boolean): void {
    const current = this.oauth().algorithms ?? ['RS256'];
    const next = on ? [...new Set([...current, alg])] : current.filter((a) => a !== alg);
    this.patchOAuth({ algorithms: ALGORITHMS.filter((a) => next.includes(a)) });
  }

  protected toggleTransport(transport: Transport, on: boolean): void {
    this.state.update((s) => {
      const current = s.runtime.transports ?? [];
      const next = on
        ? [...new Set([...current, transport])]
        : current.filter((t) => t !== transport);
      return {
        ...s,
        runtime: {
          ...s.runtime,
          transports: TRANSPORTS.map((t) => t.value).filter((t) => next.includes(t)),
        },
      };
    });
  }

  protected patchHttp(changes: NonNullable<ProjectSettings['runtime']['http']>): void {
    this.state.update((s) => ({
      ...s,
      runtime: { ...s.runtime, http: { ...s.runtime.http, ...changes } },
    }));
  }

  protected patchSecurity(changes: Partial<ProjectSettings['security']>): void {
    this.patch('security', changes);
  }

  protected setRateLimit(on: boolean): void {
    this.patch('security', { rateLimit: on ? { requestsPerMinute: 120, burst: 30 } : null });
  }

  protected patchRateLimit(changes: { requestsPerMinute?: number; burst?: number }): void {
    this.state.update((s) => ({
      ...s,
      security: { ...s.security, rateLimit: { ...(s.security.rateLimit ?? {}), ...changes } },
    }));
  }

  protected patchObservability(changes: Partial<ProjectSettings['observability']>): void {
    this.patch('observability', changes);
  }
}
