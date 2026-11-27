import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { ApiError } from '../../../core/api/api-error';
import { CredentialsApi } from '../../../core/api/credentials.api';
import { ProjectsApi } from '../../../core/api/projects.api';
import { ProjectContextService } from '../../../core/context/project-context.service';
import type { Credential, EnvRequirement } from '../../../core/models/api';
import type { EnvVarSpec } from '../../../core/models/manifest';
import { ToastService } from '../../../core/notify/toast.service';
import {
  DEFAULT_ENVIRONMENT,
  ENVIRONMENT_NAME_PATTERN,
  environmentNames,
} from '../../../core/util/environments';
import { formatRelative } from '../../../core/util/format';
import { stableStringify } from '../../../core/util/json';
import { projectCapabilities, ROLE_HINT } from '../../../core/util/roles';
import { type HasUnsavedChanges, warnOnUnload } from '../../../shared/unsaved-changes';
import { BadgeComponent } from '../../../shared/ui/badge';
import { ButtonComponent } from '../../../shared/ui/button';
import { CardComponent } from '../../../shared/ui/card';
import { ConfirmService } from '../../../shared/ui/dialog/confirm';
import { DialogService } from '../../../shared/ui/dialog/dialog.service';
import { CheckboxComponent } from '../../../shared/ui/form/checkbox';
import { InputComponent } from '../../../shared/ui/form/input';
import { KeyValueEditorComponent } from '../../../shared/ui/form/key-value-editor';
import { SelectComponent, type SelectOption } from '../../../shared/ui/form/select';
import { IconComponent } from '../../../shared/ui/icon/icon';
import { IconButtonComponent } from '../../../shared/ui/icon-button';
import { MenuButtonComponent, type MenuAction } from '../../../shared/ui/menu';
import { SkeletonComponent } from '../../../shared/ui/misc';
import { EmptyStateComponent, ErrorStateComponent } from '../../../shared/ui/states';
import {
  CredentialDialogComponent,
  type CredentialDialogData,
} from '../environment/credential-dialog';
import { SaveBarComponent } from '../save-bar';
import { settingsDraft } from '../settings-draft';

const ENV_VAR_PATTERN = /^[A-Z][A-Z0-9_]{0,99}$/;

@Component({
  selector: 'mf-builder-environment-tab',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    CheckboxComponent,
    InputComponent,
    KeyValueEditorComponent,
    SelectComponent,
    IconComponent,
    IconButtonComponent,
    MenuButtonComponent,
    SkeletonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    SaveBarComponent,
  ],
  host: { '(window:beforeunload)': 'onBeforeUnload($event)' },
  template: `
    <div class="mb-4 flex flex-wrap items-end justify-between gap-3">
      <p class="max-w-2xl text-[13px] leading-relaxed text-fg-muted">
        Generated servers are configured entirely through environment variables. Secrets are stored
        encrypted and injected when MCPForge starts a server; plain variables hold settings like
        base URLs.
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <mf-select
          class="w-44"
          size="sm"
          ariaLabel="Environment"
          [options]="environmentOptions()"
          [(value)]="environment"
          data-testid="environment-select"
        />
        @if (creatingEnv()) {
          <mf-input
            class="w-40"
            ariaLabel="New environment name"
            [mono]="true"
            placeholder="staging"
            [(value)]="newEnvName"
            [error]="newEnvError()"
            (enter)="createEnvironment()"
          />
          <button
            mfButton
            size="sm"
            variant="primary"
            type="button"
            [disabled]="!newEnvName().trim()"
            (click)="createEnvironment()"
          >
            Add
          </button>
          <button
            mfIconButton
            icon="x"
            label="Cancel"
            size="sm"
            type="button"
            (click)="creatingEnv.set(false)"
          ></button>
        } @else {
          <button
            mfButton
            size="sm"
            icon="plus"
            type="button"
            [disabled]="!caps().canEdit"
            (click)="creatingEnv.set(true)"
          >
            New environment
          </button>
          @if (environment() !== defaultEnv && caps().canEdit) {
            <button
              mfIconButton
              icon="trash"
              [label]="'Delete ' + environment()"
              size="sm"
              type="button"
              (click)="deleteEnvironment()"
            ></button>
          }
        }
      </div>
    </div>

    <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
      <div class="min-w-0 space-y-4">
        <mf-card
          [padded]="false"
          [title]="'What the server needs in ' + environment()"
          icon="list-checks"
          description="Derived from integrations, auth and your custom variables."
        >
          @if (requirements.error()) {
            <mf-error-state
              [compact]="true"
              [error]="requirements.error()"
              (retry)="requirements.reload()"
            />
          } @else if (!requirements.hasValue()) {
            <div class="space-y-2 p-4">
              @for (i of [1, 2, 3]; track i) {
                <mf-skeleton class="h-10 w-full" />
              }
            </div>
          } @else if (!requirements.value().length) {
            <mf-empty-state
              [compact]="true"
              icon="circle-check"
              title="Nothing to configure"
              description="This server doesn’t read any environment variables yet."
            />
          } @else {
            <ul class="divide-y divide-line" data-testid="env-requirements">
              @for (r of requirements.value(); track r.name) {
                <li class="flex flex-wrap items-start gap-3 px-4 py-3">
                  <mf-icon
                    [name]="statusIcon(r)"
                    class="mt-0.5 size-4 shrink-0"
                    [class]="statusClass(r)"
                  />
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <code class="font-mono text-[13px] text-fg">{{ r.name }}</code>
                      @if (r.secret) {
                        <mf-badge tone="accent" icon="lock">secret</mf-badge>
                      }
                      @if (!r.required) {
                        <mf-badge>optional</mf-badge>
                      }
                      <span class="font-mono text-2xs text-fg-subtle">{{ r.source }}</span>
                    </div>
                    <p class="mt-0.5 text-xs text-fg-muted">{{ r.description }}</p>
                    <p class="mt-1 text-xs" [class]="statusClass(r)">{{ statusText(r) }}</p>
                  </div>
                  @if (!r.satisfiedBy || r.satisfiedBy === 'default') {
                    @if (r.secret) {
                      <button
                        mfButton
                        size="sm"
                        [variant]="r.required && !r.satisfiedBy ? 'primary' : 'secondary'"
                        icon="lock"
                        type="button"
                        [disabled]="!caps().canEdit"
                        (click)="addSecret(r)"
                        data-testid="add-secret"
                      >
                        Add secret
                      </button>
                    } @else {
                      <button
                        mfButton
                        size="sm"
                        icon="pencil"
                        type="button"
                        [disabled]="!caps().canEdit"
                        (click)="setVariable(r)"
                      >
                        Set value
                      </button>
                    }
                  } @else if (r.satisfiedBy === 'credential' && credentialFor(r); as c) {
                    <button
                      mfButton
                      size="sm"
                      variant="ghost"
                      icon="rotate-cw"
                      type="button"
                      [disabled]="!caps().canEdit"
                      (click)="rotate(c)"
                    >
                      Rotate
                    </button>
                  }
                </li>
              }
            </ul>
          }
        </mf-card>

        <mf-card
          [padded]="false"
          title="Secrets"
          icon="key-round"
          description="Values are write-only — MCPForge shows a fingerprint and the last four characters."
        >
          <button
            mfButton
            size="sm"
            icon="plus"
            type="button"
            cardActions
            [disabled]="!caps().canEdit"
            (click)="addSecret(null)"
          >
            Add secret
          </button>
          @if (credentials.error()) {
            <mf-error-state
              [compact]="true"
              [error]="credentials.error()"
              (retry)="credentials.reload()"
            />
          } @else if (!credentials.hasValue() && !credentialRows().length) {
            <div class="space-y-2 p-4">
              <mf-skeleton class="h-10 w-full" /><mf-skeleton class="h-10 w-full" />
            </div>
          } @else if (!credentialRows().length) {
            <mf-empty-state
              [compact]="true"
              icon="key-round"
              title="No secrets yet"
              description="Add tokens, passwords and connection strings your integrations need."
            >
              <button
                mfButton
                size="sm"
                variant="primary"
                icon="plus"
                type="button"
                [disabled]="!caps().canEdit"
                (click)="addSecret(null)"
              >
                Add a secret
              </button>
            </mf-empty-state>
          } @else {
            <ul class="divide-y divide-line" data-testid="credential-list">
              @for (c of credentialRows(); track c.id) {
                <li class="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="text-[13px] font-medium text-fg">{{ c.name }}</span>
                      <mf-badge [tone]="c.environment ? 'info' : 'neutral'">{{
                        c.environment || 'all environments'
                      }}</mf-badge>
                      @if (!c.projectId) {
                        <mf-badge tone="accent">organization</mf-badge>
                      }
                    </div>
                    <p
                      class="mt-0.5 flex flex-wrap items-center gap-x-2 font-mono text-2xs text-fg-subtle"
                    >
                      <span class="text-fg-muted">{{ c.envVar }}</span>
                      @if (c.provider === 'EXTERNAL') {
                        <span>→ {{ c.externalRef }}</span>
                      } @else {
                        <span>••••{{ c.last4 }}</span>
                        <span>sha256:{{ c.fingerprint }}</span>
                      }
                    </p>
                  </div>
                  <span class="text-2xs text-fg-subtle">{{
                    c.rotatedAt
                      ? 'Rotated ' + relative(c.rotatedAt)
                      : 'Added ' + relative(c.createdAt)
                  }}</span>
                  <mf-menu-button
                    [items]="credentialActions(c)"
                    [label]="'Actions for ' + c.name"
                  />
                </li>
              }
            </ul>
          }
        </mf-card>
      </div>

      <div class="min-w-0 space-y-4">
        <mf-card
          [title]="'Variables · ' + environment()"
          icon="variable"
          description="Plain, non-secret values. Secrets are rejected here — add them as secrets instead."
        >
          @if (envs.hasValue()) {
            <mf-key-value-editor
              keyLabel="Variable"
              keyPlaceholder="BIKE_API_BASE_URL"
              valuePlaceholder="https://bikes.example.com"
              addLabel="Add variable"
              emptyText="No variables for this environment."
              [value]="variables()"
              (valueChange)="variables.set($event)"
            />
            @if (variablesError(); as e) {
              <p class="mf-field-error mt-2">{{ e }}</p>
            }
            <div class="mt-4 flex justify-end gap-2">
              @if (variablesDirty()) {
                <button mfButton size="sm" variant="ghost" type="button" (click)="resetVariables()">
                  Discard
                </button>
              }
              <button
                mfButton
                size="sm"
                variant="primary"
                icon="save"
                type="button"
                [loading]="savingVariables()"
                [disabled]="!variablesDirty() || !caps().canEdit"
                (click)="saveVariables()"
                data-testid="save-variables"
              >
                Save variables
              </button>
            </div>
          } @else if (envs.error()) {
            <mf-error-state [compact]="true" [error]="envs.error()" (retry)="envs.reload()" />
          } @else {
            <mf-skeleton class="h-24 w-full" />
          }
        </mf-card>

        <mf-card
          title="Custom variables"
          icon="braces"
          description="Declare extra variables your code handlers read so they show up in generated configs and docs."
        >
          @if (declarations.draft(); as d) {
            @if (d.env.length) {
              <ul class="space-y-3">
                @for (v of d.env; track $index; let i = $index) {
                  <li class="rounded-lg border border-line p-3">
                    <div class="flex items-start gap-2">
                      <mf-input
                        class="flex-1"
                        ariaLabel="Variable name"
                        [mono]="true"
                        placeholder="REPORT_TIMEZONE"
                        [value]="v.name"
                        (valueChange)="patchDeclaration(i, { name: $event.toUpperCase() })"
                        [error]="declarationErrors()[i]"
                      />
                      <button
                        mfIconButton
                        icon="trash"
                        label="Remove variable"
                        size="sm"
                        type="button"
                        class="mt-1"
                        (click)="removeDeclaration(i)"
                      ></button>
                    </div>
                    <mf-input
                      class="mt-2 block"
                      ariaLabel="Description"
                      placeholder="What it controls"
                      [value]="v.description ?? ''"
                      (valueChange)="patchDeclaration(i, { description: $event })"
                    />
                    <div class="mt-2 grid grid-cols-2 gap-2">
                      <mf-input
                        ariaLabel="Default value"
                        placeholder="Default"
                        [mono]="true"
                        [value]="v.default ?? ''"
                        (valueChange)="patchDeclaration(i, { default: $event || null })"
                        [disabled]="!!v.secret"
                      />
                      <mf-input
                        ariaLabel="Example value"
                        placeholder="Example"
                        [mono]="true"
                        [value]="v.example ?? ''"
                        (valueChange)="patchDeclaration(i, { example: $event || null })"
                      />
                    </div>
                    <div class="mt-2 flex gap-5">
                      <mf-checkbox
                        [checked]="!!v.required"
                        (checkedChange)="patchDeclaration(i, { required: $event })"
                        >Required</mf-checkbox
                      >
                      <mf-checkbox
                        [checked]="!!v.secret"
                        (checkedChange)="
                          patchDeclaration(i, {
                            secret: $event,
                            default: $event ? null : v.default,
                          })
                        "
                        >Secret</mf-checkbox
                      >
                    </div>
                  </li>
                }
              </ul>
            } @else {
              <p class="text-xs text-fg-subtle">
                None declared. Integration and auth variables are added automatically.
              </p>
            }
            <button
              mfButton
              size="sm"
              variant="ghost"
              icon="plus"
              type="button"
              class="mt-3"
              [disabled]="!caps().canEdit"
              (click)="addDeclaration()"
            >
              Declare variable
            </button>
            <mf-save-bar
              [state]="declarations"
              [invalid]="declarationsInvalid()"
              [canSave]="caps().canEdit"
              (saved)="saveDeclarations()"
            />
          } @else {
            <mf-skeleton class="h-16 w-full" />
          }
        </mf-card>
      </div>
    </div>
  `,
})
export class BuilderEnvironmentTab implements HasUnsavedChanges {
  private readonly api = inject(CredentialsApi);
  private readonly projectsApi = inject(ProjectsApi);
  private readonly context = inject(ProjectContextService);
  private readonly dialogs = inject(DialogService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly projectId = input.required<string>();

  protected readonly defaultEnv = DEFAULT_ENVIRONMENT;
  protected readonly caps = computed(() => projectCapabilities(this.context.current()?.myRole));
  protected readonly relative = (iso: string) => formatRelative(iso);

  protected readonly envs = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.api.environments(params),
  });
  protected readonly environments = computed(() =>
    environmentNames(this.envs.hasValue() ? this.envs.value() : []),
  );
  protected readonly environmentOptions = computed<SelectOption<string>[]>(() =>
    this.environments().map((e) => ({ value: e, label: e })),
  );
  protected readonly environment = linkedSignal<string[], string>({
    source: this.environments,
    computation: (names, previous) =>
      previous && names.includes(previous.value) ? previous.value : names[0],
  });
  protected readonly creatingEnv = signal(false);
  protected readonly newEnvName = signal('');
  protected readonly newEnvError = signal<string | null>(null);

  protected readonly requirements = rxResource({
    params: () => ({ projectId: this.projectId(), environment: this.environment() }),
    stream: ({ params }) => this.projectsApi.envRequirements(params.projectId, params.environment),
  });
  protected readonly credentials = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.api.list(params),
  });
  protected readonly credentialRows = linkedSignal<Credential[]>(() =>
    this.credentials.hasValue()
      ? [...this.credentials.value()].sort(
          (a, b) =>
            a.envVar.localeCompare(b.envVar) ||
            (a.environment ?? '').localeCompare(b.environment ?? ''),
        )
      : [],
  );

  private readonly savedVariables = computed(() =>
    this.envs.hasValue()
      ? (this.envs.value().find((e) => e.name === this.environment())?.variables ?? {})
      : {},
  );
  protected readonly variables = linkedSignal<Record<string, string>>(() => ({
    ...this.savedVariables(),
  }));
  protected readonly variablesDirty = computed(
    () => stableStringify(this.variables()) !== stableStringify(this.savedVariables()),
  );
  protected readonly variablesError = signal<string | null>(null);
  protected readonly savingVariables = signal(false);

  protected readonly declarations = settingsDraft(this.projectId);
  protected readonly declarationErrors = computed(() => {
    const env = this.declarations.draft()?.env ?? [];
    const seen = new Set<string>();
    return env.map((v) => {
      if (!ENV_VAR_PATTERN.test(v.name))
        return 'Uppercase letters, digits and underscores, starting with a letter.';
      if (seen.has(v.name)) return 'Declared twice.';
      seen.add(v.name);
      return null;
    });
  });
  protected readonly declarationsInvalid = computed(() =>
    this.declarationErrors().some((e) => !!e) ? 'Fix the variable names first.' : null,
  );

  hasUnsavedChanges(): boolean {
    return this.variablesDirty() || this.declarations.dirty();
  }

  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    warnOnUnload(event, this.hasUnsavedChanges());
  }

  protected statusIcon(r: EnvRequirement) {
    if (r.satisfiedBy === 'credential' || r.satisfiedBy === 'environment')
      return 'circle-check' as const;
    if (r.satisfiedBy === 'default') return 'circle-dot' as const;
    return r.required ? ('triangle-alert' as const) : ('circle-dashed' as const);
  }

  protected statusClass(r: EnvRequirement): string {
    if (r.satisfiedBy === 'credential' || r.satisfiedBy === 'environment') return 'text-success';
    if (r.satisfiedBy === 'default') return 'text-fg-muted';
    return r.required ? 'text-warning' : 'text-fg-subtle';
  }

  protected statusText(r: EnvRequirement): string {
    switch (r.satisfiedBy) {
      case 'credential':
        return 'Provided by a stored secret.';
      case 'environment':
        return `Set as a variable in ${this.environment()}.`;
      case 'default':
        return `Uses the default ${r.default ? `“${r.default}”` : ''}.`.replace(' .', '.');
      default:
        return r.required
          ? 'Missing — the server won’t start until this is provided.'
          : 'Not set (optional).';
    }
  }

  protected credentialFor(r: EnvRequirement): Credential | null {
    return this.credentialRows().find((c) => c.id === r.credentialId) ?? null;
  }

  protected credentialActions(c: Credential): MenuAction[] {
    const canEdit = this.caps().canEdit && !!c.projectId;
    return [
      {
        label: 'Rotate',
        icon: 'rotate-cw',
        disabled: !canEdit,
        hint: c.projectId ? ROLE_HINT.edit : 'Managed at organization level.',
        run: () => void this.rotate(c),
      },
      {
        label: 'Delete',
        icon: 'trash',
        danger: true,
        separatorBefore: true,
        disabled: !canEdit,
        hint: c.projectId ? ROLE_HINT.edit : 'Managed at organization level.',
        run: () => void this.removeCredential(c),
      },
    ];
  }

  protected async addSecret(r: EnvRequirement | null): Promise<void> {
    await this.openCredential({
      projectId: this.projectId(),
      envVar: r?.name,
      name: r ? r.description.replace(/\.$/, '').slice(0, 80) : undefined,
      environment: null,
      environments: this.environments(),
    });
  }

  protected async rotate(c: Credential): Promise<void> {
    await this.openCredential({
      projectId: this.projectId(),
      credential: c,
      environments: this.environments(),
    });
  }

  protected setVariable(r: EnvRequirement): void {
    this.variables.update((v) =>
      r.name in v ? v : { ...v, [r.name]: r.default ?? r.example ?? '' },
    );
  }

  protected resetVariables(): void {
    this.variables.set({ ...this.savedVariables() });
    this.variablesError.set(null);
  }

  protected saveVariables(): void {
    const name = this.environment();
    const cleaned = Object.fromEntries(Object.entries(this.variables()).filter(([k]) => k.trim()));
    const invalid = Object.keys(cleaned).find((k) => !ENV_VAR_PATTERN.test(k));
    if (invalid) {
      this.variablesError.set(
        `“${invalid}” isn’t a valid variable name. Use uppercase letters, digits and underscores.`,
      );
      return;
    }
    this.savingVariables.set(true);
    this.variablesError.set(null);
    this.api.saveEnvironment(this.projectId(), name, cleaned).subscribe({
      next: () => {
        this.savingVariables.set(false);
        this.toast.success(`Variables saved for ${name}`);
        this.envs.reload();
        this.requirements.reload();
      },
      error: (err: unknown) => {
        this.savingVariables.set(false);
        const e = ApiError.from(err);
        this.variablesError.set(e.detail || e.title);
      },
    });
  }

  protected createEnvironment(): void {
    const name = this.newEnvName().trim();
    if (!ENVIRONMENT_NAME_PATTERN.test(name)) {
      this.newEnvError.set('Lowercase letters, digits and dashes.');
      return;
    }
    if (this.environments().includes(name)) {
      this.environment.set(name);
      this.creatingEnv.set(false);
      return;
    }
    this.api.saveEnvironment(this.projectId(), name, {}).subscribe({
      next: () => {
        this.creatingEnv.set(false);
        this.newEnvName.set('');
        this.newEnvError.set(null);
        this.toast.success(`Environment ${name} created`);
        this.envs.reload();
        this.environment.set(name);
      },
      error: (err: unknown) =>
        this.newEnvError.set(ApiError.from(err).detail ?? 'Couldn’t create the environment.'),
    });
  }

  protected async deleteEnvironment(): Promise<void> {
    const name = this.environment();
    const ok = await this.confirm.confirm({
      title: `Delete the ${name} environment?`,
      message:
        'Its variables are removed. Secrets scoped to it stay until you delete them, and running servers keep their current configuration.',
      confirmLabel: 'Delete environment',
      tone: 'danger',
    });
    if (!ok) return;
    this.api.deleteEnvironment(this.projectId(), name).subscribe(() => {
      this.toast.success(`Environment ${name} deleted`);
      this.environment.set(DEFAULT_ENVIRONMENT);
      this.envs.reload();
    });
  }

  protected addDeclaration(): void {
    this.declarations.update((s) => ({
      ...s,
      env: [...s.env, { name: '', description: '', required: false, secret: false }],
    }));
  }

  protected patchDeclaration(index: number, changes: Partial<EnvVarSpec>): void {
    this.declarations.update((s) => ({
      ...s,
      env: s.env.map((v, i) => (i === index ? { ...v, ...changes } : v)),
    }));
  }

  protected removeDeclaration(index: number): void {
    this.declarations.update((s) => ({ ...s, env: s.env.filter((_, i) => i !== index) }));
  }

  protected async saveDeclarations(): Promise<void> {
    if (await this.declarations.save('Custom variables saved')) this.requirements.reload();
  }

  private async openCredential(data: CredentialDialogData): Promise<void> {
    const ref = this.dialogs.open<Credential, CredentialDialogData, CredentialDialogComponent>(
      CredentialDialogComponent,
      { width: '560px', data },
    );
    const saved = await firstValueFrom(ref.closed);
    if (!saved) return;
    this.credentials.reload();
    this.requirements.reload();
    this.context.reload();
  }

  private async removeCredential(c: Credential): Promise<void> {
    const ok = await this.confirm.confirm({
      title: `Delete ${c.name}?`,
      message: `Servers started afterwards won’t receive ${c.envVar}. Running servers keep the value until they restart.`,
      confirmLabel: 'Delete secret',
      tone: 'danger',
    });
    if (!ok) return;
    this.api.delete(this.projectId(), c.id).subscribe(() => {
      this.credentialRows.update((rows) => rows.filter((x) => x.id !== c.id));
      this.toast.success(`${c.name} deleted`);
      this.requirements.reload();
    });
  }
}
