import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { ApiError } from '../../../core/api/api-error';
import { ProjectsApi } from '../../../core/api/projects.api';
import { OrgContextService } from '../../../core/context/org-context.service';
import type {
  CreateProject,
  DeploymentTarget,
  Language,
  WizardAuthMethod,
  WizardDatabaseType,
} from '../../../core/models/api';
import type { Transport } from '../../../core/models/manifest';
import { ButtonComponent } from '../../../shared/ui/button';
import { CalloutComponent, CardComponent } from '../../../shared/ui/card';
import { CheckboxComponent } from '../../../shared/ui/form/checkbox';
import { ComboboxComponent, type ComboboxOption } from '../../../shared/ui/form/combobox';
import { InputComponent } from '../../../shared/ui/form/input';
import { RadioGroupComponent, type RadioOption } from '../../../shared/ui/form/radio-group';
import { SelectComponent, type SelectOption } from '../../../shared/ui/form/select';
import { TextareaComponent } from '../../../shared/ui/form/textarea';
import { KeyValueComponent, KeyValueListComponent } from '../../../shared/ui/key-value';
import { StepperComponent, type StepItem } from '../../../shared/ui/stepper';
import { ProjectCreatedHandler } from './project-created';

const STEPS: StepItem[] = [
  { id: 'basics', label: 'Basics', description: 'Name and purpose' },
  { id: 'runtime', label: 'Runtime', description: 'Language and transports' },
  { id: 'data', label: 'Data', description: 'Database to connect' },
  { id: 'apis', label: 'APIs', description: 'REST service to wrap' },
  { id: 'access', label: 'Access', description: 'Auth and deployment' },
  { id: 'review', label: 'Review', description: 'Create the project' },
];

const TRANSPORTS: { value: Transport; label: string; description: string }[] = [
  {
    value: 'streamable-http',
    label: 'Streamable HTTP',
    description: 'For remote clients and hosted deployments. Recommended.',
  },
  {
    value: 'stdio',
    label: 'stdio',
    description: 'The client launches the server as a local process (Claude Desktop, Cursor).',
  },
  {
    value: 'sse',
    label: 'SSE (legacy)',
    description: 'Only for older clients that predate Streamable HTTP. Python servers only.',
  },
];

const DOMAINS: ComboboxOption[] = [
  'Developer tools',
  'Customer support',
  'Analytics',
  'E-commerce',
  'Internal tools',
  'Finance',
  'DevOps',
  'Healthcare',
].map((value) => ({ value }));

const API_SUGGESTIONS: ComboboxOption[] = [
  { value: 'GitHub', description: 'Issues, pull requests and repositories' },
  { value: 'GitLab', description: 'Merge requests, pipelines and issues' },
  { value: 'Jira', description: 'Tickets, sprints and projects' },
  { value: 'Slack', description: 'Channels and messages' },
  { value: 'Internal API', description: 'A REST service inside your network' },
];

@Component({
  selector: 'mf-project-wizard',
  imports: [
    StepperComponent,
    CardComponent,
    CalloutComponent,
    InputComponent,
    TextareaComponent,
    ComboboxComponent,
    RadioGroupComponent,
    CheckboxComponent,
    SelectComponent,
    ButtonComponent,
    KeyValueListComponent,
    KeyValueComponent,
  ],
  template: `
    <div class="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
      <mf-stepper [steps]="steps" [current]="step()" (stepClick)="step.set($event)" />

      <mf-card
        [title]="steps[step()].label"
        [description]="'Step ' + (step() + 1) + ' of ' + steps.length"
        data-testid="wizard"
      >
        <div class="max-w-2xl">
          @switch (step()) {
            @case (0) {
              <div class="space-y-4">
                <mf-input
                  label="Project name"
                  placeholder="Bike fleet manager"
                  hint="Shown to people in MCPForge. The server identifier is derived from it."
                  [(value)]="name"
                  [error]="showErrors() ? nameError() : null"
                  [required]="true"
                  [maxlength]="80"
                  data-testid="wizard-name"
                />
                <mf-textarea
                  label="What should this server let an AI do?"
                  placeholder="Look up bikes, report damage and schedule repairs for our rental fleet."
                  hint="Clients show this description to the model, so be concrete."
                  [rows]="3"
                  [(value)]="description"
                  [optional]="true"
                />
                <mf-combobox
                  label="Domain"
                  placeholder="e.g. Customer support"
                  [options]="domains"
                  [allowCustom]="true"
                  [(value)]="domain"
                  [optional]="true"
                />
                @if (organizations().length > 1) {
                  <mf-select
                    label="Organization"
                    [options]="organizations()"
                    [(value)]="organizationId"
                  />
                }
              </div>
            }
            @case (1) {
              <div class="space-y-6">
                <mf-radio-group
                  label="Language of the generated server"
                  variant="cards"
                  [options]="languages"
                  [(value)]="language"
                />
                <fieldset>
                  <legend class="mf-label">Transports</legend>
                  <p class="mf-hint -mt-1 mb-3">
                    How MCP clients talk to the server. You can enable several.
                  </p>
                  <div class="space-y-3">
                    @for (t of transports; track t.value) {
                      <mf-checkbox
                        [checked]="selectedTransports().includes(t.value)"
                        (checkedChange)="toggleTransport(t.value, $event)"
                        [description]="t.description"
                        [disabled]="t.value === 'sse' && language() === 'typescript'"
                      >
                        {{ t.label }}
                      </mf-checkbox>
                    }
                  </div>
                  @if (showErrors() && selectedTransports().length === 0) {
                    <p class="mf-field-error">Choose at least one transport.</p>
                  }
                </fieldset>
              </div>
            }
            @case (2) {
              <mf-radio-group
                label="Connect a database"
                variant="cards"
                [columns]="2"
                [options]="databases"
                [(value)]="databaseType"
              />
              @if (databaseType() !== 'none') {
                <mf-callout tone="success" class="mt-4" icon="lock" title="Read-only by default">
                  The integration starts read-only: generated tools can query but not modify data
                  until an admin explicitly enables writes. You provide the connection string later
                  as a secret under Environment &amp; Secrets.
                </mf-callout>
              }
            }
            @case (3) {
              <div class="space-y-4">
                <mf-combobox
                  label="REST API to wrap"
                  placeholder="e.g. GitHub, or the name of an internal service"
                  hint="Creates a REST integration with this name. Leave empty to skip."
                  [options]="apiSuggestions"
                  [allowCustom]="true"
                  [(value)]="apiIntegration"
                  [optional]="true"
                />
                <mf-callout tone="neutral" icon="info">
                  The integration starts with the placeholder base URL
                  <code class="font-mono text-xs">https://api.example.com</code>. Set the real URL
                  and authentication in Integrations, or import an OpenAPI document to generate
                  tools automatically.
                </mf-callout>
              </div>
            }
            @case (4) {
              <div class="space-y-6">
                <mf-radio-group
                  label="How clients authenticate"
                  variant="cards"
                  [columns]="3"
                  [options]="authMethods"
                  [(value)]="authMethod"
                />
                <mf-radio-group
                  label="Where you plan to run it"
                  variant="cards"
                  [columns]="2"
                  [options]="targets"
                  [(value)]="deploymentPreference"
                />
              </div>
            }
            @case (5) {
              <mf-kv-list [columns]="2">
                <mf-kv label="Name">{{ name() }}</mf-kv>
                <mf-kv label="Language">{{
                  language() === 'python' ? 'Python' : 'TypeScript'
                }}</mf-kv>
                <mf-kv label="Domain">{{ domain() || '—' }}</mf-kv>
                <mf-kv label="Transports">{{ selectedTransports().join(', ') }}</mf-kv>
                <mf-kv label="Database">{{ labelOf(databases, databaseType()) }}</mf-kv>
                <mf-kv label="REST API">{{ apiIntegration() || 'None' }}</mf-kv>
                <mf-kv label="Client auth">{{ labelOf(authMethods, authMethod()) }}</mf-kv>
                <mf-kv label="Deployment">{{ labelOf(targets, deploymentPreference()) }}</mf-kv>
              </mf-kv-list>
              @if (description()) {
                <p class="mt-4 text-[13px] leading-relaxed text-fg-muted">{{ description() }}</p>
              }
              <mf-callout tone="accent" class="mt-5" title="What happens next">
                The project starts as a draft with no tools. Add tools in the MCP Builder (or let
                the AI Assistant draft them), connect credentials, then generate a version and run
                it in the sandbox.
              </mf-callout>
              @if (error(); as e) {
                <mf-callout tone="danger" class="mt-4" [title]="e.title">{{
                  e.detail ?? 'The project could not be created.'
                }}</mf-callout>
              }
            }
          }
        </div>

        <div
          cardFooter
          class="flex items-center justify-between gap-2 border-t border-line px-4 py-3 sm:px-5"
        >
          <button
            mfButton
            variant="ghost"
            type="button"
            icon="arrow-left"
            [disabled]="step() === 0"
            (click)="back()"
          >
            Back
          </button>
          @if (step() < steps.length - 1) {
            <button
              mfButton
              variant="primary"
              type="button"
              iconRight="arrow-right"
              (click)="next()"
              data-testid="wizard-next"
            >
              Continue
            </button>
          } @else {
            <button
              mfButton
              variant="primary"
              type="button"
              icon="check"
              [loading]="pending()"
              (click)="create()"
              data-testid="wizard-create"
            >
              Create project
            </button>
          }
        </div>
      </mf-card>
    </div>
  `,
})
export class WizardComponent {
  private readonly api = inject(ProjectsApi);
  private readonly org = inject(OrgContextService);
  private readonly created = inject(ProjectCreatedHandler);

  protected readonly steps = STEPS;
  protected readonly transports = TRANSPORTS;
  protected readonly domains = DOMAINS;
  protected readonly apiSuggestions = API_SUGGESTIONS;

  protected readonly languages: RadioOption<Language>[] = [
    {
      value: 'python',
      label: 'Python',
      description: 'MCP Python SDK 2.x with Pydantic models.',
      icon: 'code',
    },
    {
      value: 'typescript',
      label: 'TypeScript',
      description: 'Official TypeScript MCP SDK with zod schemas.',
      icon: 'braces',
    },
  ];
  protected readonly databases: RadioOption<WizardDatabaseType>[] = [
    {
      value: 'none',
      label: 'No database',
      description: 'Tools call APIs or run code only.',
      icon: 'circle-dashed',
    },
    {
      value: 'postgres',
      label: 'PostgreSQL',
      description: 'SQL queries with parameter binding.',
      icon: 'database',
    },
    {
      value: 'mysql',
      label: 'MySQL',
      description: 'SQL queries with parameter binding.',
      icon: 'database',
    },
    {
      value: 'mongodb',
      label: 'MongoDB',
      description: 'Find, count and aggregate collections.',
      icon: 'boxes',
    },
    { value: 'redis', label: 'Redis', description: 'Key-value lookups and counters.', icon: 'zap' },
  ];
  protected readonly authMethods: RadioOption<WizardAuthMethod>[] = [
    {
      value: 'none',
      label: 'None',
      description: 'For local stdio use or trusted networks.',
      icon: 'lock-keyhole',
    },
    {
      value: 'api_key',
      label: 'API key',
      description: 'Clients send a shared key per request.',
      icon: 'key-round',
    },
    {
      value: 'oauth2',
      label: 'OAuth 2.1',
      description: 'Validate access tokens from your identity provider.',
      icon: 'shield-check',
    },
  ];
  protected readonly targets: RadioOption<DeploymentTarget>[] = [
    {
      value: 'local',
      label: 'Local only',
      description: 'Run on developer machines.',
      icon: 'monitor',
    },
    {
      value: 'docker',
      label: 'Docker',
      description: 'A single container image.',
      icon: 'container',
    },
    {
      value: 'docker-compose',
      label: 'Docker Compose',
      description: 'Server plus its dependencies.',
      icon: 'boxes',
    },
    {
      value: 'kubernetes',
      label: 'Kubernetes',
      description: 'Deployment, Service and optional Ingress.',
      icon: 'network',
    },
  ];

  protected readonly step = signal(0);
  protected readonly showErrors = signal(false);
  protected readonly pending = signal(false);
  protected readonly error = signal<ApiError | null>(null);

  protected readonly name = signal('');
  protected readonly description = signal('');
  protected readonly domain = signal('');
  protected readonly organizationId = signal<string>(this.org.currentId() ?? '');
  protected readonly language = signal<Language | null>('python');
  protected readonly selectedTransports = signal<Transport[]>(['streamable-http', 'stdio']);
  protected readonly databaseType = signal<WizardDatabaseType | null>('none');
  protected readonly apiIntegration = signal('');
  protected readonly authMethod = signal<WizardAuthMethod | null>('none');
  protected readonly deploymentPreference = signal<DeploymentTarget | null>('docker');

  protected readonly organizations = computed<SelectOption<string>[]>(() =>
    this.org.memberships().map((m) => ({ value: m.organizationId, label: m.organizationName })),
  );

  private readonly localNameError = computed(() => {
    const name = this.name().trim();
    if (!name) return 'Give the project a name.';
    if (name.length < 2) return 'Use at least 2 characters.';
    return null;
  });
  /** Server-side complaint about the name (e.g. duplicate); cleared as soon as the name changes. */
  private readonly serverNameError = linkedSignal<string, string | null>({
    source: this.name,
    computation: () => null,
  });
  protected readonly nameError = computed(() => this.localNameError() ?? this.serverNameError());

  protected toggleTransport(transport: Transport, checked: boolean): void {
    this.selectedTransports.update((list) =>
      checked ? [...new Set([...list, transport])] : list.filter((t) => t !== transport),
    );
  }

  protected labelOf<T extends string>(options: RadioOption<T>[], value: T | null): string {
    return options.find((o) => o.value === value)?.label ?? '—';
  }

  protected next(): void {
    if (!this.stepValid(this.step())) {
      this.showErrors.set(true);
      return;
    }
    this.showErrors.set(false);
    if (this.step() === 1 && this.language() === 'typescript') {
      this.selectedTransports.update((list) => list.filter((t) => t !== 'sse'));
    }
    this.step.update((s) => Math.min(STEPS.length - 1, s + 1));
  }

  protected back(): void {
    this.step.update((s) => Math.max(0, s - 1));
  }

  protected create(): void {
    for (let i = 0; i < STEPS.length - 1; i++) {
      if (!this.stepValid(i)) {
        this.step.set(i);
        this.showErrors.set(true);
        return;
      }
    }
    const body: CreateProject = {
      name: this.name().trim(),
      description: this.description().trim() || undefined,
      domain: this.domain().trim() || undefined,
      language: this.language() ?? 'python',
      organizationId: this.organizationId() || undefined,
      wizard: {
        databaseType: this.databaseType() ?? 'none',
        apiIntegration: this.apiIntegration().trim() || undefined,
        authMethod: this.authMethod() ?? 'none',
        deploymentPreference: this.deploymentPreference() ?? undefined,
        transports: this.selectedTransports(),
      },
    };
    this.pending.set(true);
    this.error.set(null);
    this.api.create(body).subscribe({
      next: (project) => this.created.done(project),
      error: (err: unknown) => {
        this.pending.set(false);
        const e = ApiError.from(err);
        this.error.set(e);
        const nameProblem =
          e.fieldError('name') ??
          (e.status === 409 ? (e.detail ?? 'A project with this name already exists.') : undefined);
        if (nameProblem) {
          this.serverNameError.set(nameProblem);
          this.step.set(0);
          this.showErrors.set(true);
        }
      },
    });
  }

  private stepValid(step: number): boolean {
    if (step === 0) return !this.localNameError();
    if (step === 1) return this.selectedTransports().length > 0 && !!this.language();
    return true;
  }
}
