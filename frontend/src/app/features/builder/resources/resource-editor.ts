import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ApiError } from '../../../core/api/api-error';
import { IntegrationsApi } from '../../../core/api/integrations.api';
import { ResourcesApi } from '../../../core/api/resources.api';
import type { Language, Resource } from '../../../core/models/api';
import type {
  HandlerSpec,
  ResourceParameterType,
  ResourceSpec,
} from '../../../core/models/manifest';
import { ToastService } from '../../../core/notify/toast.service';
import { stableStringify } from '../../../core/util/json';
import { ButtonComponent } from '../../../shared/ui/button';
import { CalloutComponent } from '../../../shared/ui/card';
import { DrawerLayoutComponent } from '../../../shared/ui/dialog/dialog-layout';
import { guardDialogClose } from '../../../shared/ui/dialog/guarded-close';
import { SwitchComponent } from '../../../shared/ui/form/checkbox';
import { ComboboxComponent, type ComboboxOption } from '../../../shared/ui/form/combobox';
import { InputComponent } from '../../../shared/ui/form/input';
import { SelectComponent, type SelectOption } from '../../../shared/ui/form/select';
import { TagInputComponent } from '../../../shared/ui/form/tag-input';
import { TextareaComponent } from '../../../shared/ui/form/textarea';
import { HandlerEditorComponent } from '../../tools/editor/handler-editor';
import {
  defaultHandler,
  SCOPE_PATTERN,
  TOOL_NAME_PATTERN,
  validateHandler,
} from '../../tools/editor/tool-draft';

export interface ResourceEditorData {
  projectId: string;
  language: Language;
  resource: Resource | null;
  canEdit: boolean;
}

const URI_PATTERN = /^[a-z][a-z0-9+.-]*:\/\/\S+$/;
const MIME_TYPES: ComboboxOption[] = [
  'application/json',
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/html',
  'application/yaml',
].map((m) => ({ value: m, label: m }));
const PARAMETER_TYPES: SelectOption<ResourceParameterType>[] = [
  { value: 'string', label: 'String' },
  { value: 'integer', label: 'Integer' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'Boolean' },
];

interface ResourceDraft {
  uri: string;
  name: string;
  title: string;
  description: string;
  mimeType: string;
  enabled: boolean;
  parameterTypes: Record<string, ResourceParameterType>;
  handler: HandlerSpec;
  scopes: string[];
  required: boolean;
}

function uriTemplateParams(uri: string): string[] {
  return [...new Set([...uri.matchAll(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g)].map((m) => m[1]))];
}

function toDraft(spec: ResourceSpec | null, language: Language): ResourceDraft {
  return {
    uri: spec?.uri ?? '',
    name: spec?.name ?? '',
    title: spec?.title ?? '',
    description: spec?.description ?? '',
    mimeType: spec?.mimeType ?? 'application/json',
    enabled: spec?.enabled ?? true,
    parameterTypes: { ...(spec?.parameterTypes ?? {}) },
    handler: spec ? structuredClone(spec.handler) : defaultHandler('static', '', language),
    scopes: [...(spec?.access?.scopes ?? [])],
    required: spec?.access?.required !== false,
  };
}

function toSpec(d: ResourceDraft): ResourceSpec {
  const spec: ResourceSpec = {
    uri: d.uri.trim(),
    name: d.name.trim(),
    description: d.description.trim(),
    mimeType: d.mimeType.trim() || 'application/json',
    enabled: d.enabled,
    handler: d.handler,
  };
  if (d.title.trim()) spec.title = d.title.trim();
  // Variables default to string, so only other types are kept, and only for variables still in the URI.
  const typed = uriTemplateParams(spec.uri).filter(
    (p) => (d.parameterTypes[p] ?? 'string') !== 'string',
  );
  if (typed.length)
    spec.parameterTypes = Object.fromEntries(typed.map((p) => [p, d.parameterTypes[p]]));
  if (d.scopes.length || !d.required)
    spec.access = {
      ...(d.required ? {} : { required: false }),
      ...(d.scopes.length ? { scopes: d.scopes } : {}),
    };
  return spec;
}

/** Drawer to create or edit a resource (read-only data clients can load into context). */
@Component({
  selector: 'mf-resource-editor',
  imports: [
    DrawerLayoutComponent,
    ButtonComponent,
    CalloutComponent,
    SwitchComponent,
    ComboboxComponent,
    InputComponent,
    SelectComponent,
    TagInputComponent,
    TextareaComponent,
    HandlerEditorComponent,
  ],
  template: `
    @let d = draft();
    <mf-drawer
      [title]="data.resource ? data.resource.name : 'New resource'"
      description="Read-only data a client can attach to the conversation, addressed by URI."
      [canClose]="canClose"
    >
      <div class="space-y-5">
        @if (error(); as e) {
          <mf-callout tone="danger" [title]="e.title">{{ e.detail }}</mf-callout>
        }
        <div class="grid gap-4 sm:grid-cols-2">
          <mf-input
            class="sm:col-span-2"
            label="URI"
            [mono]="true"
            [required]="true"
            [value]="d.uri"
            (valueChange)="patch({ uri: $event })"
            [error]="shown().uri"
            placeholder="bikes://{bike_id}/summary"
            hint="Use {param} segments to make it a template; each one is passed to the handler."
            data-testid="resource-uri"
          />
          @if (uriParams().length) {
            <fieldset
              class="grid gap-3 sm:col-span-2 sm:grid-cols-3"
              data-testid="resource-parameter-types"
            >
              <legend class="mb-2 text-xs text-fg-muted">
                URI parameter types — values are converted before they reach the handler.
              </legend>
              @for (param of uriParams(); track param) {
                <mf-select
                  [label]="param"
                  size="sm"
                  [options]="parameterTypeOptions"
                  [value]="d.parameterTypes[param] ?? 'string'"
                  (valueChange)="setParameterType(param, $event)"
                />
              }
            </fieldset>
          }
          <mf-input
            label="Name"
            [mono]="true"
            [required]="true"
            [value]="d.name"
            (valueChange)="patch({ name: $event })"
            [error]="shown().name"
            placeholder="bike_summary"
          />
          <mf-input
            label="Title"
            [optional]="true"
            [value]="d.title"
            (valueChange)="patch({ title: $event })"
            placeholder="Bike summary"
          />
          <mf-textarea
            class="sm:col-span-2"
            label="Description"
            [rows]="3"
            [value]="d.description"
            (valueChange)="patch({ description: $event })"
            placeholder="Latest odometer, fuel efficiency and last service for a bike."
          />
          <mf-combobox
            label="MIME type"
            [allowCustom]="true"
            [mono]="true"
            [options]="mimeTypes"
            [value]="d.mimeType"
            (valueChange)="patch({ mimeType: $event })"
          />
          <div class="pt-6">
            <mf-switch
              [checked]="d.enabled"
              (checkedChange)="patch({ enabled: $event })"
              description="Disabled resources are left out of generated servers."
              >Enabled</mf-switch
            >
          </div>
        </div>

        <section>
          <h3 class="mf-section-title mb-3">Handler</h3>
          <mf-handler-editor
            [handler]="d.handler"
            (handlerChange)="patch({ handler: $event })"
            [integrations]="integrations.value() ?? []"
            [projectId]="data.projectId"
            [language]="data.language"
            operation="read"
            [parameterNames]="uriParams()"
          />
          @if (shown().handler) {
            <p class="mf-field-error">{{ shown().handler }}</p>
          }
        </section>

        <section class="space-y-3">
          <h3 class="mf-section-title">Access</h3>
          <mf-switch
            [checked]="d.required"
            (checkedChange)="patch({ required: $event })"
            description="Applies when client authentication is enabled."
            >Require an authenticated caller</mf-switch
          >
          <mf-tag-input
            label="Required scopes"
            [optional]="true"
            [mono]="true"
            [value]="d.scopes"
            (valueChange)="patch({ scopes: $event })"
            [validate]="validateScope"
            placeholder="bikes:read"
          />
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
          [disabled]="!data.canEdit || (!!data.resource && !dirty())"
          (click)="save()"
          data-testid="save-resource"
        >
          {{ data.resource ? 'Save resource' : 'Create resource' }}
        </button>
      </ng-container>
    </mf-drawer>
  `,
})
export class ResourceEditorComponent {
  protected readonly data = inject<ResourceEditorData>(DIALOG_DATA);
  private readonly ref = inject<DialogRef<Resource>>(DialogRef);
  private readonly api = inject(ResourcesApi);
  private readonly integrationsApi = inject(IntegrationsApi);
  private readonly toast = inject(ToastService);

  protected readonly mimeTypes = MIME_TYPES;
  private readonly baseline = toDraft(this.data.resource?.spec ?? null, this.data.language);
  protected readonly draft = signal<ResourceDraft>(structuredClone(this.baseline));
  protected readonly dirty = computed(
    () => stableStringify(toSpec(this.draft())) !== stableStringify(toSpec(this.baseline)),
  );
  protected readonly attempted = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<ApiError | null>(null);
  protected readonly canClose = guardDialogClose(() => this.dirty());

  protected readonly integrations = rxResource({
    params: () => this.data.projectId,
    stream: ({ params }) => this.integrationsApi.list(params),
    defaultValue: [],
  });

  protected readonly parameterTypeOptions = PARAMETER_TYPES;
  protected readonly uriParams = computed(() => uriTemplateParams(this.draft().uri));
  private readonly errors = computed(() => {
    const d = this.draft();
    const out: Partial<Record<'uri' | 'name' | 'handler', string>> = {};
    if (!URI_PATTERN.test(d.uri.trim()))
      out.uri = 'Use a URI with a scheme, e.g. docs://handbook or bikes://{bike_id}/summary.';
    if (!TOOL_NAME_PATTERN.test(d.name.trim()))
      out.name = 'Lowercase letters, digits and underscores, starting with a letter.';
    const handler = validateHandler(d.handler);
    if (handler) out.handler = handler;
    return out;
  });
  protected readonly shown = computed(() => (this.attempted() ? this.errors() : {}));
  protected readonly validateScope = (scope: string) =>
    SCOPE_PATTERN.test(scope) ? null : 'Letters, digits and _ . : * - only.';

  protected patch(changes: Partial<ResourceDraft>): void {
    this.draft.update((d) => ({ ...d, ...changes }));
    this.error.set(null);
  }

  protected setParameterType(name: string, type: ResourceParameterType | ''): void {
    this.patch({ parameterTypes: { ...this.draft().parameterTypes, [name]: type || 'string' } });
  }

  protected async cancel(): Promise<void> {
    if (await this.canClose()) this.ref.close();
  }

  protected save(): void {
    this.attempted.set(true);
    if (Object.keys(this.errors()).length) return;
    const spec = toSpec(this.draft());
    const existing = this.data.resource;
    this.saving.set(true);
    const request = existing
      ? this.api.update(this.data.projectId, existing.id, spec)
      : this.api.create(this.data.projectId, spec);
    request.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.toast.success(existing ? 'Resource saved' : 'Resource created');
        this.ref.close(saved);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.error.set(ApiError.from(err));
      },
    });
  }
}
