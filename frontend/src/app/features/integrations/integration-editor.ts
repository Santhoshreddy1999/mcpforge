import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiError } from '../../core/api/api-error';
import { IntegrationsApi } from '../../core/api/integrations.api';
import type { Integration } from '../../core/models/api';
import type {
  FilesystemIntegration,
  IntegrationSpec,
  LlmIntegration,
  MongoIntegration,
  RedisIntegration,
  RestAuthType,
  RestIntegration,
  RestPreset,
  SqlIntegration,
} from '../../core/models/manifest';
import { ToastService } from '../../core/notify/toast.service';
import { integrationEnv } from '../../core/util/env-names';
import { toIdentifier } from '../../core/util/format';
import { stableStringify } from '../../core/util/json';
import { BadgeComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CalloutComponent } from '../../shared/ui/card';
import { ConfirmService } from '../../shared/ui/dialog/confirm';
import { DrawerLayoutComponent } from '../../shared/ui/dialog/dialog-layout';
import { guardDialogClose } from '../../shared/ui/dialog/guarded-close';
import { SwitchComponent } from '../../shared/ui/form/checkbox';
import { InputComponent } from '../../shared/ui/form/input';
import { KeyValueEditorComponent } from '../../shared/ui/form/key-value-editor';
import { SelectComponent, type SelectOption } from '../../shared/ui/form/select';
import { TagInputComponent } from '../../shared/ui/form/tag-input';
import { TextareaComponent } from '../../shared/ui/form/textarea';
import { IconComponent } from '../../shared/ui/icon/icon';
import {
  integrationKind,
  newIntegrationSpec,
  REST_PRESETS,
  supportsReadOnly,
} from './integration-presets';

export interface IntegrationEditorData {
  projectId: string;
  integration: Integration | null;
  /** Initial definition for a new integration. */
  spec?: IntegrationSpec;
  takenKeys: string[];
  canEdit: boolean;
  isAdmin: boolean;
}

const KEY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

const AUTH_TYPES: SelectOption<RestAuthType>[] = [
  { value: 'none', label: 'No authentication' },
  { value: 'bearer', label: 'Bearer token' },
  { value: 'api_key_header', label: 'API key in a header' },
  { value: 'api_key_query', label: 'API key in the query string' },
  { value: 'basic', label: 'Basic (username + password)' },
  { value: 'oauth2_client_credentials', label: 'OAuth 2 client credentials' },
];
const LLM_PROVIDERS: SelectOption<LlmIntegration['provider']>[] = [
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'gemini', label: 'Google Gemini' },
];
const PRESET_OPTIONS: SelectOption<RestPreset>[] = REST_PRESETS.map((p) => ({
  value: p.preset,
  label: p.label,
}));

function asNumber(text: string): number | undefined {
  if (!text.trim()) return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

/** Drawer to create or edit an integration (connection details only — secrets live in credentials). */
@Component({
  selector: 'mf-integration-editor',
  imports: [
    RouterLink,
    BadgeComponent,
    ButtonComponent,
    CalloutComponent,
    DrawerLayoutComponent,
    SwitchComponent,
    InputComponent,
    KeyValueEditorComponent,
    SelectComponent,
    TagInputComponent,
    TextareaComponent,
    IconComponent,
  ],
  template: `
    @let s = spec();
    <mf-drawer
      [title]="data.integration ? data.integration.name : 'New ' + kind().label + ' integration'"
      [description]="kind().description"
      [canClose]="canClose"
    >
      <div class="space-y-6">
        @if (error(); as e) {
          <mf-callout tone="danger" [title]="e.title" data-testid="integration-error">{{
            e.detail
          }}</mf-callout>
        }

        @if (rest(); as r) {
          @if (!data.integration) {
            <mf-select
              label="Preset"
              [options]="presets"
              [value]="r.preset ?? 'generic'"
              (valueChange)="applyPreset($event || 'generic')"
              hint="Fills in the base URL, auth scheme and headers for well-known APIs."
              data-testid="rest-preset"
            />
          }
        }

        <div class="grid gap-4 sm:grid-cols-2">
          <mf-input
            label="Name"
            [required]="true"
            [value]="s.name"
            (valueChange)="setName($event)"
            [error]="shown().name"
            data-testid="integration-name"
          />
          <mf-input
            label="Key"
            [mono]="true"
            [required]="true"
            [value]="s.id"
            (valueChange)="setKey($event)"
            [readonly]="!!data.integration"
            [error]="shown().id"
            [hint]="
              data.integration
                ? 'Referenced by handlers, so it can’t change.'
                : 'Handlers reference the integration by this key.'
            "
          />
          <mf-textarea
            class="sm:col-span-2"
            label="Description"
            [optional]="true"
            [rows]="2"
            [value]="s.description ?? ''"
            (valueChange)="patch({ description: $event || null })"
          />
        </div>

        @if (rest(); as r) {
          <section class="space-y-4">
            <h3 class="mf-section-title">Connection</h3>
            <mf-input
              label="Base URL"
              [mono]="true"
              [required]="true"
              type="url"
              [value]="r.baseUrl"
              (valueChange)="patch({ baseUrl: $event })"
              [error]="shown().baseUrl"
              placeholder="https://api.example.com/v1"
              data-testid="integration-base-url"
            />
            <div class="grid gap-4 sm:grid-cols-2">
              <mf-select
                label="Authentication"
                [options]="authTypes"
                [value]="r.auth?.type ?? 'none'"
                (valueChange)="patchAuth({ type: $event || 'none' })"
              />
              @switch (r.auth?.type) {
                @case ('bearer') {
                  <mf-input
                    label="Scheme"
                    [optional]="true"
                    [value]="r.auth?.scheme ?? ''"
                    (valueChange)="patchAuth({ scheme: $event || null })"
                    placeholder="Bearer"
                  />
                }
                @case ('api_key_header') {
                  <mf-input
                    label="Header name"
                    [mono]="true"
                    [value]="r.auth?.headerName ?? ''"
                    (valueChange)="patchAuth({ headerName: $event || null })"
                    placeholder="X-API-Key"
                  />
                }
                @case ('api_key_query') {
                  <mf-input
                    label="Query parameter"
                    [mono]="true"
                    [value]="r.auth?.queryParam ?? ''"
                    (valueChange)="patchAuth({ queryParam: $event || null })"
                    placeholder="api_key"
                  />
                }
                @case ('oauth2_client_credentials') {
                  <mf-input
                    label="Token URL"
                    [mono]="true"
                    [optional]="true"
                    [value]="r.auth?.tokenUrl ?? ''"
                    (valueChange)="patchAuth({ tokenUrl: $event || null })"
                    placeholder="https://auth.example.com/oauth/token"
                  />
                }
              }
            </div>
            @if (r.auth?.type === 'oauth2_client_credentials') {
              <mf-tag-input
                label="Scopes"
                [optional]="true"
                [mono]="true"
                [value]="r.auth?.scopes ?? []"
                (valueChange)="patchAuth({ scopes: $event })"
              />
            }
            @if (r.auth?.type && r.auth.type !== 'none') {
              <mf-switch
                [checked]="!!r.auth.optional"
                (checkedChange)="patchAuth({ optional: $event || undefined })"
                description="Send credentials only when they are configured, so public endpoints also work without them."
              >
                Credentials are optional
              </mf-switch>
            }
            <mf-key-value-editor
              label="Default headers"
              [optional]="true"
              [value]="r.headers ?? {}"
              (valueChange)="patch({ headers: $event })"
              keyPlaceholder="Accept"
              valuePlaceholder="application/json"
              addLabel="Add header"
              emptyText="No extra headers."
            />
          </section>

          <details class="group rounded-lg border border-line">
            <summary
              class="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-[13px] font-medium text-fg"
            >
              <mf-icon
                name="chevron-right"
                class="size-4 text-fg-subtle transition-transform group-open:rotate-90"
              />
              Limits and network
            </summary>
            <div class="space-y-4 border-t border-line px-4 py-4">
              <div class="grid gap-4 sm:grid-cols-3">
                <mf-input
                  label="Timeout (s)"
                  type="number"
                  [min]="1"
                  [max]="300"
                  [value]="String(r.timeoutSeconds ?? 15)"
                  (valueChange)="patch({ timeoutSeconds: asNumber($event) })"
                />
                <mf-input
                  label="Retries"
                  type="number"
                  [min]="0"
                  [max]="10"
                  [value]="String(r.maxRetries ?? 2)"
                  (valueChange)="patch({ maxRetries: asNumber($event) })"
                  hint="Only for idempotent requests."
                />
                <mf-input
                  label="Max response (MB)"
                  type="number"
                  [min]="1"
                  [max]="100"
                  [value]="String((r.maxResponseBytes ?? 5242880) / 1048576)"
                  (valueChange)="setMaxResponse($event)"
                />
              </div>
              <mf-tag-input
                label="Allowed hosts"
                [optional]="true"
                [mono]="true"
                [value]="r.allowedHosts ?? []"
                (valueChange)="patch({ allowedHosts: $event })"
                placeholder="uploads.example.com"
                hint="Extra hosts the server may follow redirects or links to. The base URL host is always allowed."
              />
              <mf-switch
                [checked]="r.verifyTls !== false"
                (checkedChange)="patch({ verifyTls: $event })"
                description="Turn off only for self-signed certificates in development."
                >Verify TLS certificates</mf-switch
              >
              <mf-switch
                [checked]="!!r.allowPrivateNetwork"
                (checkedChange)="patch({ allowPrivateNetwork: $event })"
                description="Lets the generated server reach private, loopback and link-local addresses. Leave off for public APIs."
              >
                Allow private network addresses
              </mf-switch>
              @if (r.verifyTls === false) {
                <mf-callout tone="warning"
                  >Without TLS verification, traffic to this API can be intercepted.</mf-callout
                >
              }
            </div>
          </details>
        }

        @if (sql(); as q) {
          <section class="space-y-4">
            <h3 class="mf-section-title">Database</h3>
            <div class="grid gap-4 sm:grid-cols-2">
              <mf-input
                label="Default schema"
                [optional]="true"
                [mono]="true"
                [value]="q.defaultSchema ?? ''"
                (valueChange)="patch({ defaultSchema: $event || null })"
                [placeholder]="q.type === 'postgres' ? 'public' : 'app'"
              />
              <mf-input
                label="Statement timeout (ms)"
                type="number"
                [min]="100"
                [max]="600000"
                [value]="String(q.statementTimeoutMs ?? 15000)"
                (valueChange)="patch({ statementTimeoutMs: asNumber($event) })"
              />
              <mf-input
                label="Pool min"
                type="number"
                [min]="0"
                [max]="50"
                [value]="String(q.poolMin ?? 1)"
                (valueChange)="patch({ poolMin: asNumber($event) })"
              />
              <mf-input
                label="Pool max"
                type="number"
                [min]="1"
                [max]="100"
                [value]="String(q.poolMax ?? 5)"
                (valueChange)="patch({ poolMax: asNumber($event) })"
              />
            </div>
          </section>
        }
        @if (mongo(); as m) {
          <mf-input
            label="Database"
            [mono]="true"
            [required]="true"
            [value]="m.database"
            (valueChange)="patch({ database: $event })"
            [error]="shown().database"
            placeholder="app"
          />
        }
        @if (redis(); as rd) {
          <mf-input
            label="Key prefix"
            [optional]="true"
            [mono]="true"
            [value]="rd.keyPrefix ?? ''"
            (valueChange)="patch({ keyPrefix: $event })"
            placeholder="app:"
            hint="Prepended to every key so tools can’t touch unrelated data."
          />
        }
        @if (fs(); as f) {
          <div class="grid gap-4 sm:grid-cols-2">
            <mf-input
              label="Root folder"
              [mono]="true"
              [value]="f.root ?? './data'"
              (valueChange)="patch({ root: $event })"
              hint="Paths outside it are rejected."
            />
            <mf-input
              label="Max file size (KB)"
              type="number"
              [min]="1"
              [value]="String(Math.round((f.maxFileBytes ?? 1048576) / 1024))"
              (valueChange)="setMaxFile($event)"
            />
          </div>
          <mf-tag-input
            label="Allowed extensions"
            [optional]="true"
            [mono]="true"
            [value]="f.allowedExtensions ?? []"
            (valueChange)="patch({ allowedExtensions: $event })"
            placeholder=".md"
            hint="Leave empty to allow any text file."
          />
        }
        @if (llm(); as l) {
          <div class="grid gap-4 sm:grid-cols-2">
            <mf-select
              label="Provider"
              [options]="providers"
              [value]="l.provider"
              (valueChange)="patch({ provider: $event || 'openai' })"
            />
            <mf-input
              label="Model"
              [mono]="true"
              [required]="true"
              [value]="l.model"
              (valueChange)="patch({ model: $event })"
              [error]="shown().model"
              placeholder="gpt-4.1-mini"
            />
            <mf-input
              label="Base URL"
              [optional]="true"
              [mono]="true"
              [value]="l.baseUrl ?? ''"
              (valueChange)="patch({ baseUrl: $event || null })"
              placeholder="https://api.openai.com/v1"
              hint="For proxies or compatible gateways."
            />
            <mf-input
              label="Timeout (s)"
              type="number"
              [min]="1"
              [max]="600"
              [value]="String(l.timeoutSeconds ?? 60)"
              (valueChange)="patch({ timeoutSeconds: asNumber($event) })"
            />
          </div>
        }

        @if (readOnlyCapable()) {
          <section
            class="flex flex-wrap items-start gap-3 rounded-lg border p-4"
            [class]="
              isReadOnly() ? 'border-success/30 bg-success/5' : 'border-warning/40 bg-warning/5'
            "
            data-testid="read-only-section"
          >
            <mf-icon
              [name]="isReadOnly() ? 'shield-check' : 'triangle-alert'"
              class="mt-0.5 size-4 shrink-0"
              [class]="isReadOnly() ? 'text-success' : 'text-warning'"
            />
            <div class="min-w-0 flex-1">
              <p class="text-[13px] font-medium text-fg">
                {{ isReadOnly() ? 'Read-only access' : 'Write access enabled' }}
              </p>
              <p class="mt-0.5 text-xs leading-relaxed text-fg-muted">
                @if (isReadOnly()) {
                  Tools can only read. Statements and commands that change data are rejected by the
                  generated server.
                } @else {
                  Tools may insert, update and delete data. Use credentials with the narrowest
                  permissions possible.
                }
              </p>
              @if (!data.isAdmin && isReadOnly()) {
                <p class="mt-1 text-xs text-fg-subtle">
                  Only project admins can enable write access. The change is recorded in the audit
                  log.
                </p>
              }
            </div>
            @if (isReadOnly()) {
              <button
                mfButton
                size="sm"
                variant="secondary"
                icon="pencil"
                type="button"
                [disabled]="!data.isAdmin || !data.canEdit"
                (click)="enableWrites()"
                data-testid="enable-writes"
              >
                Enable writes
              </button>
            } @else {
              <button
                mfButton
                size="sm"
                variant="secondary"
                icon="lock"
                type="button"
                [disabled]="!data.canEdit"
                (click)="patch({ readOnly: true })"
              >
                Make read-only
              </button>
            }
          </section>
        }

        <section>
          <h3 class="mf-section-title mb-1">Environment variables</h3>
          <p class="mb-3 text-xs text-fg-muted">
            The generated server reads these at runtime. Store secrets on the Environment & Secrets
            tab — they’re encrypted and never shown again.
          </p>
          <ul
            class="divide-y divide-line rounded-md border border-line"
            data-testid="integration-env"
          >
            @for (v of env(); track v.name) {
              <li class="flex flex-wrap items-center gap-2 px-3 py-2">
                <code class="font-mono text-xs text-fg">{{ v.name }}</code>
                @if (v.secret) {
                  <mf-badge tone="accent" icon="lock">secret</mf-badge>
                }
                @if (v.required) {
                  <mf-badge tone="warning">required</mf-badge>
                } @else if (v.default) {
                  <span class="font-mono text-2xs text-fg-subtle">default {{ v.default }}</span>
                }
                <span class="w-full text-xs text-fg-subtle">{{ v.description }}</span>
              </li>
            }
          </ul>
          <a
            class="mf-link mt-2 inline-flex items-center gap-1 text-xs"
            [routerLink]="['/projects', data.projectId, 'builder', 'environment']"
            (click)="leave()"
          >
            Manage secrets <mf-icon name="arrow-right" class="size-3" />
          </a>
        </section>
      </div>
      <ng-container drawerFooter>
        <button mfButton variant="ghost" type="button" (click)="cancel()">Cancel</button>
        <button
          mfButton
          variant="primary"
          icon="save"
          type="button"
          [loading]="saving()"
          [disabled]="!data.canEdit || (!!data.integration && !dirty())"
          (click)="save()"
          data-testid="save-integration"
        >
          {{ data.integration ? 'Save integration' : 'Add integration' }}
        </button>
      </ng-container>
    </mf-drawer>
  `,
})
export class IntegrationEditorComponent {
  protected readonly data = inject<IntegrationEditorData>(DIALOG_DATA);
  private readonly ref = inject<DialogRef<Integration>>(DialogRef);
  private readonly api = inject(IntegrationsApi);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  protected readonly String = String;
  protected readonly Math = Math;
  protected readonly asNumber = asNumber;
  protected readonly authTypes = AUTH_TYPES;
  protected readonly providers = LLM_PROVIDERS;
  protected readonly presets = PRESET_OPTIONS;

  private readonly baseline: IntegrationSpec = structuredClone(
    this.data.integration?.config ?? this.data.spec ?? newIntegrationSpec('rest'),
  );
  protected readonly spec = signal<IntegrationSpec>(structuredClone(this.baseline));
  protected readonly dirty = computed(
    () => stableStringify(this.spec()) !== stableStringify(this.baseline),
  );
  protected readonly attempted = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<ApiError | null>(null);
  protected readonly canClose = guardDialogClose(() => this.dirty());
  private keyTouched = !!this.data.integration;

  protected readonly kind = computed(() => integrationKind(this.spec().type));
  protected readonly rest = computed(() => this.narrow<RestIntegration>(['rest']));
  protected readonly sql = computed(() => this.narrow<SqlIntegration>(['postgres', 'mysql']));
  protected readonly mongo = computed(() => this.narrow<MongoIntegration>(['mongodb']));
  protected readonly redis = computed(() => this.narrow<RedisIntegration>(['redis']));
  protected readonly fs = computed(() => this.narrow<FilesystemIntegration>(['filesystem']));
  protected readonly llm = computed(() => this.narrow<LlmIntegration>(['llm']));
  protected readonly readOnlyCapable = computed(() => supportsReadOnly(this.spec().type));
  protected readonly isReadOnly = computed(() => {
    const s = this.spec() as { readOnly?: boolean };
    return s.readOnly !== false;
  });
  protected readonly env = computed(() => integrationEnv(this.spec()));

  private readonly errors = computed(() => {
    const s = this.spec();
    const out: Partial<Record<'name' | 'id' | 'baseUrl' | 'database' | 'model', string>> = {};
    if (!s.name.trim()) out.name = 'A name is required.';
    if (!KEY_PATTERN.test(s.id))
      out.id = 'Lowercase letters, digits and underscores, starting with a letter.';
    else if (!this.data.integration && this.data.takenKeys.includes(s.id))
      out.id = 'Another integration already uses this key.';
    if (s.type === 'rest' && !/^https?:\/\/\S+$/.test(s.baseUrl.trim()))
      out.baseUrl = 'Enter an http(s) URL, e.g. https://api.example.com.';
    if (s.type === 'mongodb' && !s.database.trim()) out.database = 'Enter the database name.';
    if (s.type === 'llm' && !s.model.trim()) out.model = 'Enter a model name.';
    return out;
  });
  protected readonly shown = computed(() => (this.attempted() ? this.errors() : {}));

  protected patch(changes: Record<string, unknown>): void {
    const next: Record<string, unknown> = { ...this.spec() };
    for (const [key, value] of Object.entries(changes)) {
      if (value === undefined) delete next[key];
      else next[key] = value;
    }
    this.spec.set(next as unknown as IntegrationSpec);
    this.error.set(null);
  }

  protected patchAuth(changes: Record<string, unknown>): void {
    const rest = this.rest();
    if (rest) this.patch({ auth: { ...(rest.auth ?? {}), ...changes } });
  }

  protected setName(name: string): void {
    this.patch({ name });
    if (!this.keyTouched) this.patch({ id: toIdentifier(name) || this.spec().id });
  }

  protected setKey(id: string): void {
    this.keyTouched = true;
    this.patch({ id });
  }

  protected applyPreset(preset: RestPreset): void {
    const spec = newIntegrationSpec('rest', preset);
    if (this.keyTouched) spec.id = this.spec().id;
    this.spec.set(spec);
  }

  protected setMaxResponse(text: string): void {
    const mb = asNumber(text);
    this.patch({ maxResponseBytes: mb === undefined ? undefined : Math.round(mb * 1048576) });
  }

  protected setMaxFile(text: string): void {
    const kb = asNumber(text);
    this.patch({ maxFileBytes: kb === undefined ? undefined : Math.round(kb * 1024) });
  }

  protected async enableWrites(): Promise<void> {
    const ok = await this.confirm.confirm({
      title: 'Allow writes?',
      message: `Tools using “${this.spec().name}” will be able to change data. Only enable this for credentials with narrowly scoped permissions.`,
      details: [
        'Write and destructive tools still need admin approval before they are exposed.',
        'The change is recorded in the audit log when you save.',
      ],
      confirmLabel: 'Enable write access',
      tone: 'danger',
    });
    if (ok) this.patch({ readOnly: false });
  }

  /** Closing for an in-drawer navigation link. */
  protected leave(): void {
    if (!this.dirty()) this.ref.close();
  }

  protected async cancel(): Promise<void> {
    if (await this.canClose()) this.ref.close();
  }

  protected save(): void {
    this.attempted.set(true);
    if (Object.keys(this.errors()).length) return;
    const spec = this.cleaned();
    const existing = this.data.integration;
    this.saving.set(true);
    const request = existing
      ? this.api.update(this.data.projectId, existing.id, spec)
      : this.api.create(this.data.projectId, spec);
    request.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.toast.success(
          existing ? 'Integration saved' : `${saved.name} added`,
          existing ? undefined : 'Add its credentials, then test the connection.',
        );
        this.ref.close(saved);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        const e = ApiError.from(err);
        this.error.set(e);
      },
    });
  }

  private cleaned(): IntegrationSpec {
    const spec = structuredClone(this.spec()) as unknown as Record<string, unknown>;
    spec['name'] = String(spec['name']).trim();
    if (spec['type'] === 'rest') {
      spec['baseUrl'] = String(spec['baseUrl']).trim();
      const headers = spec['headers'] as Record<string, string> | undefined;
      if (headers && !Object.keys(headers).length) delete spec['headers'];
    }
    return spec as unknown as IntegrationSpec;
  }

  private narrow<T extends IntegrationSpec>(types: IntegrationSpec['type'][]): T | null {
    const s = this.spec();
    return types.includes(s.type) ? (s as T) : null;
  }
}
