import {
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ApiError } from '../../../core/api/api-error';
import { IntegrationsApi } from '../../../core/api/integrations.api';
import { ToolsApi } from '../../../core/api/tools.api';
import { ProjectContextService } from '../../../core/context/project-context.service';
import type { Tool } from '../../../core/models/api';
import type {
  Operation,
  SchemaNode,
  ToolAnnotationsSpec,
  ToolSpec,
} from '../../../core/models/manifest';
import { ToastService } from '../../../core/notify/toast.service';
import { toIdentifier } from '../../../core/util/format';
import { prettyJson, stableStringify } from '../../../core/util/json';
import { projectCapabilities, ROLE_HINT } from '../../../core/util/roles';
import { approvalView, operationView } from '../../../core/util/status';
import { CodeEditorComponent } from '../../../shared/editor/code-editor';
import { SCHEMA_NODE_SCHEMA, validateSchemaNode } from '../../../shared/schema/manifest-validation';
import { ParamBuilderComponent } from '../../../shared/schema/param-builder';
import { typeLabel, type FieldModel } from '../../../shared/schema/schema-fields';
import { BadgeComponent } from '../../../shared/ui/badge';
import { ButtonComponent } from '../../../shared/ui/button';
import { CalloutComponent, CardComponent } from '../../../shared/ui/card';
import { ConfirmService } from '../../../shared/ui/dialog/confirm';
import { SwitchComponent } from '../../../shared/ui/form/checkbox';
import { InputComponent } from '../../../shared/ui/form/input';
import { RadioGroupComponent, type RadioOption } from '../../../shared/ui/form/radio-group';
import { SelectComponent, type SelectOption } from '../../../shared/ui/form/select';
import { TagInputComponent } from '../../../shared/ui/form/tag-input';
import { TextareaComponent } from '../../../shared/ui/form/textarea';
import { MenuButtonComponent, type MenuAction } from '../../../shared/ui/menu';
import { KbdComponent, SkeletonComponent } from '../../../shared/ui/misc';
import { EmptyStateComponent, ErrorStateComponent } from '../../../shared/ui/states';
import {
  SegmentedComponent,
  TabsComponent,
  type SegmentOption,
  type TabItem,
} from '../../../shared/ui/tabs';
import { HandlerEditorComponent } from './handler-editor';
import { ToolApprovalComponent } from './tool-approval';
import {
  draftFromSpec,
  emptyDraft,
  inputSchemaOf,
  outputSchemaOf,
  resetsApproval,
  SCOPE_PATTERN,
  specFromDraft,
  splitObjectSchema,
  TOOL_NAME_PATTERN,
  validateDraft,
  type DraftErrors,
  type OutputMode,
  type ToolDraft,
} from './tool-draft';
import { ToolExamplesEditorComponent } from './tool-examples-editor';
import { ToolRevisionsComponent } from './tool-revisions';
import { ToolTestPanelComponent } from './tool-test-panel';

export type ToolEditorTab =
  | 'general'
  | 'input'
  | 'output'
  | 'handler'
  | 'access'
  | 'examples'
  | 'schema'
  | 'test'
  | 'history';

const TAB_FOR_ERROR: Record<keyof DraftErrors, ToolEditorTab> = {
  name: 'general',
  title: 'general',
  description: 'general',
  version: 'general',
  timeoutSeconds: 'general',
  input: 'input',
  output: 'output',
  handler: 'handler',
  tests: 'examples',
};

const OPERATIONS: RadioOption<Operation>[] = [
  {
    value: 'read',
    label: 'Read',
    icon: 'eye',
    description: 'Only reads data. Included in generated servers right away.',
  },
  {
    value: 'write',
    label: 'Write',
    icon: 'pencil',
    description: 'Creates or changes data. Needs admin approval first.',
  },
  {
    value: 'destructive',
    label: 'Destructive',
    icon: 'flame',
    description: 'Deletes or irreversibly changes data. Needs approval.',
  },
];

type Hint = 'auto' | 'yes' | 'no';
const HINT_OPTIONS: SelectOption<Hint>[] = [
  { value: 'auto', label: 'Derive from operation' },
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
];
const HINTS: { key: keyof ToolAnnotationsSpec; label: string; hint: string }[] = [
  { key: 'readOnlyHint', label: 'Read-only', hint: 'The tool does not modify its environment.' },
  {
    key: 'destructiveHint',
    label: 'Destructive',
    hint: 'Updates may be destructive rather than additive.',
  },
  {
    key: 'idempotentHint',
    label: 'Idempotent',
    hint: 'Calling it twice with the same arguments has no extra effect.',
  },
  {
    key: 'openWorldHint',
    label: 'Open world',
    hint: 'Interacts with external systems beyond your own data.',
  },
];

let editorCounter = 0;

/**
 * Full tool editor used by the builder route and the registry drawer. Holds a local draft and
 * saves it as a new revision (`PUT`) or a new tool (`POST`).
 */
@Component({
  selector: 'mf-tool-editor',
  imports: [
    RouterLink,
    BadgeComponent,
    ButtonComponent,
    CalloutComponent,
    CardComponent,
    CodeEditorComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    HandlerEditorComponent,
    InputComponent,
    KbdComponent,
    MenuButtonComponent,
    ParamBuilderComponent,
    RadioGroupComponent,
    SegmentedComponent,
    SelectComponent,
    SkeletonComponent,
    SwitchComponent,
    TabsComponent,
    TagInputComponent,
    TextareaComponent,
    ToolApprovalComponent,
    ToolExamplesEditorComponent,
    ToolRevisionsComponent,
    ToolTestPanelComponent,
  ],
  host: { class: 'block', '(document:keydown)': 'onKeydown($event)' },
  template: `
    @if (toolId() && !tool()) {
      @if (toolResource.error(); as err) {
        @if (notFound()) {
          <div class="mf-card">
            <mf-empty-state
              icon="wrench"
              title="Tool not found"
              description="It may have been deleted or renamed in another tab."
            >
              <a
                mfButton
                variant="primary"
                [routerLink]="['/projects', projectId(), 'builder', 'tools']"
                >Back to tools</a
              >
            </mf-empty-state>
          </div>
        } @else {
          <mf-card
            ><mf-error-state
              [error]="err"
              title="The tool couldn’t be loaded"
              (retry)="toolResource.reload()"
          /></mf-card>
        }
      } @else {
        <div class="space-y-3">
          <mf-skeleton class="h-7 w-64" />
          <mf-skeleton class="h-9 w-full" />
          <mf-skeleton class="h-64 w-full" />
        </div>
      }
    } @else {
      @let d = draft();
      @let op = opView();
      <div class="space-y-4" data-testid="tool-editor">
        <div class="flex flex-wrap items-start gap-3">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <h2
                class="truncate font-mono text-lg font-semibold tracking-tight text-fg"
                data-testid="tool-editor-title"
              >
                {{ d.name || 'new_tool' }}
              </h2>
              <mf-badge [tone]="op.tone" [icon]="op.icon">{{ op.label }}</mf-badge>
              @if (tool(); as t) {
                @if (t.approval.status !== 'not_required') {
                  <mf-badge [tone]="approval(t.approval.status).tone">{{
                    approval(t.approval.status).label
                  }}</mf-badge>
                }
                @if (!t.enabled) {
                  <mf-badge tone="neutral" icon="circle-pause">Disabled</mf-badge>
                }
                <span class="font-mono text-2xs text-fg-subtle">r{{ t.revision }}</span>
              } @else {
                <mf-badge tone="accent">New</mf-badge>
              }
              @if (dirty() && tool()) {
                <mf-badge tone="warning" [dot]="true" data-testid="unsaved-badge"
                  >Unsaved changes</mf-badge
                >
              }
            </div>
            <p class="mt-1 truncate text-xs text-fg-muted">
              {{
                d.title ||
                  (tool()
                    ? 'Edit the definition, then save to create a new revision.'
                    : 'Define what the tool does, its parameters and where its data comes from.')
              }}
            </p>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            @if (tool()) {
              <mf-menu-button [items]="menuItems()" label="Tool actions" />
            }
            <button
              mfButton
              variant="primary"
              icon="save"
              [loading]="saving()"
              [disabled]="!caps().canEdit || (!!tool() && !dirty())"
              (click)="save()"
              data-testid="save-tool"
            >
              {{ tool() ? 'Save' : 'Create tool' }}
            </button>
          </div>
        </div>

        @if (!caps().canEdit) {
          <mf-callout tone="info">You can view this tool. {{ roleHint.edit }}</mf-callout>
        }

        @if (tool(); as t) {
          @if (t.operation !== 'read' || t.approval.status !== 'not_required') {
            <mf-tool-approval
              [projectId]="projectId()"
              [tool]="t"
              [canApprove]="caps().isAdmin"
              [dirty]="dirty()"
              (changed)="applySaved($event, false)"
            />
          }
        } @else if (d.operation !== 'read') {
          <mf-callout tone="warning" icon="shield-alert" title="Approval required">
            Write and destructive tools are created as “pending”. They stay out of generated servers
            until a project admin approves them.
          </mf-callout>
        }

        @if (approvalWillReset()) {
          <mf-callout tone="warning" title="Saving resets the approval">
            You changed the operation, parameters, handler or access of an approved tool. It goes
            back to “pending” and an admin has to approve it again.
          </mf-callout>
        }

        @if (serverError(); as e) {
          <mf-callout tone="danger" [title]="e.title" data-testid="tool-save-error">
            {{ e.detail }}
            @if (e.fieldErrors.length) {
              <ul class="mt-1 list-disc pl-4">
                @for (f of e.fieldErrors; track $index) {
                  <li>
                    <code class="font-mono text-2xs">{{ f.field }}</code> — {{ f.message }}
                  </li>
                }
              </ul>
            }
          </mf-callout>
        } @else if (attempted() && errorList().length) {
          <mf-callout
            tone="danger"
            [title]="
              'Fix ' +
              errorList().length +
              (errorList().length === 1 ? ' problem' : ' problems') +
              ' before saving'
            "
          >
            <ul class="space-y-0.5">
              @for (e of errorList(); track e.key) {
                <li>
                  <button type="button" class="text-left hover:underline" (click)="tab.set(e.tab)">
                    {{ e.message }}
                  </button>
                </li>
              }
            </ul>
          </mf-callout>
        }

        <mf-tabs [tabs]="tabs()" [(active)]="tab" label="Tool sections" />

        <div class="min-w-0" role="tabpanel">
          @switch (tab()) {
            @case ('general') {
              <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
                <mf-card>
                  <div class="grid gap-4 sm:grid-cols-2">
                    <mf-input
                      label="Name"
                      [mono]="true"
                      [required]="true"
                      [value]="d.name"
                      (valueChange)="setName($event)"
                      [error]="errors().name"
                      placeholder="get_fuel_records"
                      hint="The identifier clients call: lowercase, digits and underscores."
                      [readonly]="!caps().canEdit"
                      data-testid="tool-name"
                    />
                    <mf-input
                      label="Title"
                      [optional]="true"
                      [value]="d.title"
                      (valueChange)="setTitle($event)"
                      [error]="errors().title"
                      placeholder="Get fuel records"
                      hint="Human-friendly name shown in client UIs."
                      [readonly]="!caps().canEdit"
                    />
                    <mf-textarea
                      class="sm:col-span-2"
                      label="Description"
                      [required]="true"
                      [rows]="4"
                      [value]="d.description"
                      (valueChange)="patch({ description: $event })"
                      [error]="errors().description"
                      placeholder="Fetch fuel fill-ups for a bike, newest first, optionally limited to a date range."
                      hint="Written for the model: what it does, when to use it and what it returns."
                      [readonly]="!caps().canEdit"
                      data-testid="tool-description"
                    />
                  </div>
                  <div class="mt-5">
                    <mf-radio-group
                      label="Operation"
                      variant="cards"
                      [columns]="3"
                      [options]="operations"
                      [value]="d.operation"
                      (valueChange)="patch({ operation: $event ?? 'read' })"
                    />
                  </div>
                  <div class="mt-5 grid gap-4 sm:grid-cols-3">
                    <mf-input
                      label="Timeout"
                      type="number"
                      [optional]="true"
                      [min]="1"
                      [max]="600"
                      [value]="d.timeoutSeconds === null ? '' : String(d.timeoutSeconds)"
                      (valueChange)="setTimeoutSeconds($event)"
                      [error]="errors().timeoutSeconds"
                      placeholder="30"
                      hint="Seconds before the call is aborted."
                    />
                    <mf-input
                      label="Version"
                      [mono]="true"
                      [value]="d.version"
                      (valueChange)="patch({ version: $event })"
                      [error]="errors().version"
                      hint="Semantic version of this tool’s contract."
                    />
                    <div class="pt-6">
                      <mf-switch
                        [checked]="d.enabled"
                        (checkedChange)="patch({ enabled: $event })"
                        [disabled]="!caps().canEdit"
                        description="Disabled tools stay in the project but are left out of generated servers."
                      >
                        Enabled
                      </mf-switch>
                    </div>
                  </div>
                  <div class="mt-5 grid gap-4 sm:grid-cols-2">
                    <mf-tag-input
                      label="Tags"
                      [optional]="true"
                      [value]="d.tags"
                      (valueChange)="patch({ tags: $event })"
                      placeholder="fuel, reports"
                      hint="Used for search and grouping in the registry."
                    />
                    <mf-tag-input
                      label="Depends on"
                      [optional]="true"
                      [mono]="true"
                      [value]="d.dependsOn"
                      (valueChange)="patch({ dependsOn: $event })"
                      [validate]="validateDependency"
                      placeholder="list_bikes"
                      hint="Tools this one relies on; they can’t be deleted while referenced."
                    />
                  </div>
                </mf-card>

                <mf-card
                  title="How clients see it"
                  icon="eye"
                  description="What tools/list returns for this tool."
                >
                  <div class="space-y-3 text-[13px]">
                    <div>
                      <p class="font-mono text-fg">{{ d.name || 'new_tool' }}</p>
                      @if (d.title) {
                        <p class="text-xs text-fg-muted">{{ d.title }}</p>
                      }
                    </div>
                    <p class="leading-relaxed whitespace-pre-line text-fg-muted">
                      {{ d.description || 'No description yet.' }}
                    </p>
                    <div>
                      <p class="mf-overline mb-1.5">Parameters</p>
                      <ul class="space-y-1.5">
                        @for (p of previewParams(); track p.name) {
                          <li class="flex flex-wrap items-baseline gap-x-2">
                            <code class="font-mono text-xs text-fg">{{ p.name }}</code>
                            <span class="font-mono text-2xs text-accent-text">{{ p.type }}</span>
                            @if (p.required) {
                              <span class="text-2xs text-warning">required</span>
                            }
                            @if (p.description) {
                              <span class="w-full text-xs text-fg-subtle">{{ p.description }}</span>
                            }
                          </li>
                        } @empty {
                          <li class="text-xs text-fg-subtle">No parameters.</li>
                        }
                      </ul>
                    </div>
                  </div>
                </mf-card>
              </div>
            }

            @case ('input') {
              <mf-card
                title="Input parameters"
                icon="list-tree"
                description="The arguments a client must provide. Each one becomes a property of the tool’s JSON Schema input."
              >
                <div cardActions class="flex items-center gap-2">
                  <button
                    mfButton
                    size="sm"
                    variant="ghost"
                    icon="braces"
                    type="button"
                    (click)="tab.set('schema')"
                  >
                    View JSON Schema
                  </button>
                </div>
                <mf-param-builder
                  [fields]="d.inputFields"
                  (fieldsChange)="patch({ inputFields: $event })"
                  [issues]="attempted() ? validation().inputIssues : []"
                  data-testid="input-builder"
                />
                <div class="mt-4 border-t border-line pt-4">
                  <mf-switch
                    [checked]="d.inputExtras['additionalProperties'] === true"
                    (checkedChange)="setInputExtra('additionalProperties', $event ? true : false)"
                    description="When off (recommended), calls with unknown arguments are rejected instead of silently ignored."
                  >
                    Allow extra arguments
                  </mf-switch>
                </div>
              </mf-card>
            }

            @case ('output') {
              <mf-card
                title="Output schema"
                icon="square-check"
                description="Optional. With an output schema the server returns validated structured content that clients can rely on."
              >
                <mf-segmented
                  cardActions
                  label="Output schema mode"
                  [options]="outputModes"
                  [value]="d.outputMode"
                  (valueChange)="setOutputMode($event)"
                />
                @switch (d.outputMode) {
                  @case ('none') {
                    <p class="text-[13px] text-fg-muted">
                      The tool returns plain content. Add a schema when clients should get
                      structured, typed results.
                    </p>
                  }
                  @case ('object') {
                    <mf-param-builder
                      [fields]="d.outputFields"
                      (fieldsChange)="patch({ outputFields: $event })"
                      [issues]="attempted() ? validation().outputIssues : []"
                    />
                  }
                  @case ('json') {
                    <mf-code-editor
                      language="json"
                      [height]="320"
                      [value]="outputJsonText()"
                      (valueChange)="onOutputJson($event)"
                      [schema]="schemaNodeSchema"
                      [path]="'tool-output-' + uid + '.json'"
                      ariaLabel="Output schema"
                    />
                    @if (outputJsonError()) {
                      <p class="mf-field-error">{{ outputJsonError() }}</p>
                    } @else {
                      <p class="mf-hint">
                        Any schema from the supported subset, e.g. an array of objects.
                      </p>
                    }
                  }
                }
                @if (attempted() && errors().output) {
                  <p class="mf-field-error">{{ errors().output }}</p>
                }
              </mf-card>
            }

            @case ('handler') {
              <mf-card
                title="Handler"
                icon="workflow"
                description="Where the data comes from when the tool is called. Connection details and secrets live in the integration."
              >
                <mf-handler-editor
                  [handler]="d.handler"
                  (handlerChange)="patch({ handler: $event })"
                  [integrations]="integrations.value() ?? []"
                  [projectId]="projectId()"
                  [language]="language()"
                  [operation]="d.operation"
                  [parameterNames]="paramNames()"
                  [readonly]="!caps().canEdit"
                />
              </mf-card>
            }

            @case ('access') {
              <div class="grid gap-4 lg:grid-cols-2">
                <mf-card
                  title="Access"
                  icon="lock-keyhole"
                  description="Applies when the server has client authentication enabled (Auth & Security)."
                >
                  <div class="space-y-4">
                    <mf-switch
                      [checked]="d.access.required !== false"
                      (checkedChange)="setAccess({ required: $event ? undefined : false })"
                      description="Turn off only for harmless tools such as health checks."
                    >
                      Require an authenticated caller
                    </mf-switch>
                    <mf-tag-input
                      label="Required scopes"
                      [optional]="true"
                      [mono]="true"
                      [value]="d.access.scopes ?? []"
                      (valueChange)="setAccess({ scopes: $event.length ? $event : undefined })"
                      [validate]="validateScope"
                      placeholder="fuel:write"
                      hint="The caller’s token must carry all of these scopes."
                    />
                  </div>
                </mf-card>
                <mf-card
                  title="Client hints"
                  icon="info"
                  description="MCP tool annotations. Clients use them to decide when to ask the user for confirmation."
                >
                  <div class="space-y-3">
                    @for (h of hints; track h.key) {
                      <div class="grid grid-cols-[minmax(0,1fr)_180px] items-center gap-3">
                        <div>
                          <p class="text-[13px] font-medium text-fg">{{ h.label }}</p>
                          <p class="text-xs text-fg-subtle">{{ h.hint }}</p>
                        </div>
                        <mf-select
                          size="sm"
                          [ariaLabel]="h.label"
                          [options]="hintOptions"
                          [value]="hintValue(h.key)"
                          (valueChange)="setHint(h.key, $event)"
                        />
                      </div>
                    }
                  </div>
                </mf-card>
              </div>
            }

            @case ('examples') {
              <mf-tool-examples-editor
                [examples]="d.examples"
                (examplesChange)="patch({ examples: $event })"
                [tests]="d.tests"
                (testsChange)="patch({ tests: $event })"
                [handlerType]="d.handler.type"
                [inputSchema]="inputSchema()"
                [error]="attempted() ? errors().tests : null"
              />
            }

            @case ('schema') {
              <mf-card
                title="JSON Schema"
                icon="braces"
                description="Edit the raw schema — changes sync back to the visual builder as soon as the JSON is valid."
              >
                <mf-segmented
                  cardActions
                  label="Schema"
                  [options]="schemaTargets"
                  [(value)]="schemaTarget"
                />
                @if (schemaTarget() === 'input') {
                  <mf-code-editor
                    language="json"
                    [height]="420"
                    [value]="inputJsonText()"
                    (valueChange)="onInputJson($event)"
                    [schema]="schemaNodeSchema"
                    [path]="'tool-input-' + uid + '.json'"
                    ariaLabel="Input JSON Schema"
                    data-testid="input-schema-editor"
                  />
                  @if (inputJsonError()) {
                    <p class="mf-field-error" data-testid="schema-error">{{ inputJsonError() }}</p>
                  } @else {
                    <p class="mf-hint">
                      Must be <code class="font-mono">type: object</code>. Supported keywords match
                      the manifest’s schema subset.
                    </p>
                  }
                } @else if (d.outputMode === 'none') {
                  <mf-empty-state
                    icon="square-check"
                    title="No output schema"
                    description="Add one on the Output tab."
                    [compact]="true"
                  >
                    <button
                      mfButton
                      size="sm"
                      type="button"
                      (click)="setOutputMode('object'); tab.set('output')"
                    >
                      Add output schema
                    </button>
                  </mf-empty-state>
                } @else {
                  <mf-code-editor
                    language="json"
                    [height]="420"
                    [value]="outputJsonText()"
                    (valueChange)="onOutputJson($event)"
                    [schema]="schemaNodeSchema"
                    [path]="'tool-output-' + uid + '.json'"
                    ariaLabel="Output JSON Schema"
                  />
                  @if (outputJsonError()) {
                    <p class="mf-field-error">{{ outputJsonError() }}</p>
                  }
                }
              </mf-card>
            }

            @case ('test') {
              @if (tool(); as t) {
                <mf-card
                  title="Test against a running server"
                  icon="flask-conical"
                  description="Calls the tool on a sandbox server with real integrations and credentials."
                >
                  @if (dirty()) {
                    <mf-callout tone="info" class="mb-4"
                      >Tests run the saved revision. Save, generate a version and restart the server
                      to test your latest edits.</mf-callout
                    >
                  }
                  <mf-tool-test-panel [projectId]="projectId()" [tool]="t" />
                </mf-card>
              }
            }

            @case ('history') {
              @if (tool(); as t) {
                <mf-card
                  title="Revisions"
                  icon="history"
                  description="Every save is kept. Load an older revision into the editor and save to roll back."
                >
                  <mf-tool-revisions
                    [projectId]="projectId()"
                    [tool]="t"
                    [disabled]="!caps().canEdit"
                    (restore)="loadRevision($event)"
                  />
                </mf-card>
              }
            }
          }
        </div>

        @if (caps().canEdit && (dirty() || !tool())) {
          <div
            class="sticky bottom-0 z-10 -mx-1 animate-fade-in rounded-lg border border-line bg-overlay/95 px-4 py-3 shadow-pop backdrop-blur"
            data-testid="save-bar"
          >
            <div class="flex flex-wrap items-center gap-3">
              <p class="text-xs text-fg-muted">
                @if (tool()) {
                  Unsaved changes — saving creates revision r{{ (tool()?.revision ?? 0) + 1 }}.
                } @else {
                  The tool is created when you save.
                }
              </p>
              @if (tool()) {
                <input
                  class="mf-input h-8 min-w-48 flex-1 py-1 text-xs"
                  placeholder="Change note (optional)"
                  aria-label="Change note"
                  [value]="changeNote()"
                  (input)="changeNote.set($any($event.target).value)"
                  maxlength="500"
                />
              } @else {
                <span class="flex-1"></span>
              }
              <span class="hidden text-2xs text-fg-subtle sm:inline"
                ><mf-kbd>{{ modKey }}</mf-kbd> <mf-kbd>S</mf-kbd></span
              >
              @if (tool()) {
                <button mfButton size="sm" variant="ghost" type="button" (click)="discard()">
                  Discard
                </button>
              } @else {
                <button
                  mfButton
                  size="sm"
                  variant="ghost"
                  type="button"
                  (click)="closeRequested.emit()"
                >
                  Cancel
                </button>
              }
              <button
                mfButton
                size="sm"
                variant="primary"
                icon="save"
                [loading]="saving()"
                (click)="save()"
                data-testid="save-tool-bar"
              >
                {{ tool() ? 'Save changes' : 'Create tool' }}
              </button>
            </div>
          </div>
        }
      </div>
    }
  `,
})
export class ToolEditorComponent {
  private readonly toolsApi = inject(ToolsApi);
  private readonly integrationsApi = inject(IntegrationsApi);
  private readonly context = inject(ProjectContextService);
  private readonly toast = inject(ToastService);
  private readonly confirmService = inject(ConfirmService);

  readonly projectId = input.required<string>();
  readonly toolId = input<string | null>(null);
  /** Pre-filled definition for a new tool (AI assistant hand-off, duplicates). */
  readonly seed = input<ToolSpec | null>(null);
  readonly initialTab = input<ToolEditorTab>('general');

  readonly saved = output<{ tool: Tool; created: boolean }>();
  readonly removed = output<Tool>();
  readonly duplicated = output<Tool>();
  readonly closeRequested = output<void>();

  protected readonly uid = editorCounter++;
  protected readonly String = String;
  protected readonly operations = OPERATIONS;
  protected readonly hints = HINTS;
  protected readonly hintOptions = HINT_OPTIONS;
  protected readonly roleHint = ROLE_HINT;
  protected readonly schemaNodeSchema = SCHEMA_NODE_SCHEMA;
  protected readonly modKey =
    typeof navigator !== 'undefined' && /Mac|iP(hone|ad)/.test(navigator.platform) ? '⌘' : 'Ctrl';
  protected readonly approval = approvalView;
  protected readonly outputModes: SegmentOption<OutputMode>[] = [
    { value: 'none', label: 'None' },
    { value: 'object', label: 'Object' },
    { value: 'json', label: 'Custom' },
  ];
  protected readonly schemaTargets: SegmentOption<'input' | 'output'>[] = [
    { value: 'input', label: 'Input' },
    { value: 'output', label: 'Output' },
  ];

  protected readonly caps = computed(() => projectCapabilities(this.context.current()?.myRole));
  protected readonly language = computed(() => this.context.current()?.language ?? 'python');

  protected readonly toolResource = rxResource({
    params: () => {
      const toolId = this.toolId();
      return toolId ? { projectId: this.projectId(), toolId } : undefined;
    },
    stream: ({ params }) => this.toolsApi.get(params.projectId, params.toolId),
  });
  /**
   * The saved tool; replaced in place after save/approve. While the route reloads the same
   * tool (e.g. `new` → its id after creation) the previous value is kept to avoid a flash.
   */
  protected readonly tool = linkedSignal<
    { value: Tool | undefined; id: string | null },
    Tool | null
  >({
    source: () => ({
      value: this.toolResource.hasValue() ? this.toolResource.value() : undefined,
      id: this.toolId(),
    }),
    computation: (src, previous) =>
      src.value ?? (previous?.value && previous.value.id === src.id ? previous.value : null),
  });
  protected readonly notFound = computed(() => {
    const e = this.toolResource.error();
    return e instanceof ApiError && e.status === 404;
  });

  protected readonly integrations = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.integrationsApi.list(params),
    defaultValue: [],
  });
  private readonly siblings = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.toolsApi.list(params),
    defaultValue: [],
  });

  /** The definition the draft is compared against (saved spec or seed). */
  private readonly baseline = computed<ToolDraft>(() => {
    const t = this.tool();
    if (t) return draftFromSpec(t.spec);
    const seed = this.seed();
    return seed ? draftFromSpec(seed) : emptyDraft(untracked(this.language));
  });
  protected readonly draft = linkedSignal<ToolDraft>(() => this.baseline());
  private readonly baselineKey = computed(() => stableStringify(specFromDraft(this.baseline())));
  protected readonly currentSpec = computed(() => specFromDraft(this.draft()));
  readonly dirty = computed(
    () =>
      stableStringify(this.currentSpec()) !== this.baselineKey() ||
      (!this.tool() && !!this.draft().name),
  );

  protected readonly tab = linkedSignal<ToolEditorTab>(() => this.initialTab());
  protected readonly schemaTarget = signal<'input' | 'output'>('input');
  protected readonly attempted = signal(false);
  protected readonly saving = signal(false);
  protected readonly serverError = signal<ApiError | null>(null);
  protected readonly changeNote = signal('');
  private nameTouched = false;

  private readonly takenNames = computed(() =>
    (this.siblings.value() ?? []).filter((t) => t.id !== this.tool()?.id).map((t) => t.name),
  );
  protected readonly validation = computed(() => validateDraft(this.draft(), this.takenNames()));
  protected readonly errors = computed<DraftErrors>(() => {
    const all = this.validation().errors;
    if (this.attempted()) return all;
    const d = this.draft();
    return {
      name: d.name ? all.name : undefined,
      title: all.title,
      version: all.version,
      timeoutSeconds: all.timeoutSeconds,
    };
  });
  protected readonly errorList = computed(() =>
    (Object.entries(this.validation().errors) as [keyof DraftErrors, string][]).map(
      ([key, message]) => ({ key, message, tab: TAB_FOR_ERROR[key] }),
    ),
  );

  protected readonly opView = computed(() => operationView(this.draft().operation));
  protected readonly inputSchema = computed(() => inputSchemaOf(this.draft()));
  protected readonly paramNames = computed(() =>
    this.draft()
      .inputFields.map((f) => f.name.trim())
      .filter(Boolean),
  );
  protected readonly previewParams = computed(() =>
    this.draft()
      .inputFields.filter((f) => f.name.trim())
      .map((f: FieldModel) => {
        const schema = (this.inputSchema().properties ?? {})[f.name.trim()];
        return {
          name: f.name.trim(),
          type: typeLabel(schema),
          required: f.required,
          description: f.description ?? '',
        };
      }),
  );

  protected readonly approvalWillReset = computed(() => {
    const t = this.tool();
    return (
      !!t &&
      t.approval.status === 'approved' &&
      t.operation !== 'read' &&
      resetsApproval(t.spec, this.currentSpec())
    );
  });

  protected readonly tabs = computed<TabItem<ToolEditorTab>[]>(() => {
    const d = this.draft();
    const errs = this.attempted() ? this.validation().errors : {};
    const mark = (...keys: (keyof DraftErrors)[]) => (keys.some((k) => errs[k]) ? '!' : null);
    const saved = !!this.tool();
    return [
      {
        id: 'general',
        label: 'General',
        icon: 'info',
        badge: mark('name', 'title', 'description', 'version', 'timeoutSeconds'),
      },
      {
        id: 'input',
        label: 'Parameters',
        icon: 'list-tree',
        badge: mark('input') ?? (d.inputFields.length || null),
      },
      { id: 'output', label: 'Output', icon: 'square-check', badge: mark('output') },
      { id: 'handler', label: 'Handler', icon: 'workflow', badge: mark('handler') },
      { id: 'access', label: 'Access', icon: 'lock-keyhole' },
      {
        id: 'examples',
        label: 'Examples & tests',
        icon: 'test-tube',
        badge: mark('tests') ?? (d.examples.length + d.tests.length || null),
      },
      { id: 'schema', label: 'JSON Schema', icon: 'braces' },
      { id: 'test', label: 'Test', icon: 'flask-conical', disabled: !saved },
      { id: 'history', label: 'History', icon: 'history', disabled: !saved },
    ];
  });

  protected readonly menuItems = computed<MenuAction[]>(() => {
    const t = this.tool();
    if (!t) return [];
    const canEdit = this.caps().canEdit;
    return [
      {
        label: 'Duplicate',
        icon: 'copy-plus',
        disabled: !canEdit,
        hint: ROLE_HINT.edit,
        run: () => this.duplicate(t),
      },
      { label: 'Export as JSON', icon: 'file-json', run: () => this.copySpec(t) },
      {
        label: 'Delete tool',
        icon: 'trash',
        danger: true,
        separatorBefore: true,
        disabled: !canEdit,
        hint: ROLE_HINT.edit,
        run: () => void this.remove(t),
      },
    ];
  });

  // JSON Schema text kept in sync with the draft; a valid edit flows back into the fields.
  protected readonly inputJsonText = linkedSignal<SchemaNode, string>({
    source: () => this.inputSchema(),
    computation: (schema, previous) =>
      previous && sameJson(previous.value, schema) ? previous.value : prettyJson(schema),
  });
  protected readonly inputJsonError = signal<string | null>(null);
  private readonly outputSchema = computed(() => outputSchemaOf(this.draft()));
  protected readonly outputJsonText = linkedSignal<SchemaNode | null, string>({
    source: () => this.outputSchema(),
    computation: (schema, previous) =>
      previous && sameJson(previous.value, schema)
        ? previous.value
        : prettyJson(schema ?? { type: 'object', properties: {} }),
  });
  protected readonly outputJsonError = signal<string | null>(null);

  protected readonly validateDependency = (name: string): string | null => {
    if (!TOOL_NAME_PATTERN.test(name)) return 'Use a tool name such as list_bikes.';
    if (name === this.draft().name.trim()) return 'A tool can’t depend on itself.';
    return this.takenNames().includes(name) ? null : `No tool named “${name}” in this project.`;
  };
  protected readonly validateScope = (scope: string): string | null =>
    SCOPE_PATTERN.test(scope) ? null : 'Letters, digits and _ . : * - only (max 100).';

  constructor() {
    effect(() => {
      this.tool();
      untracked(() => {
        this.inputJsonError.set(null);
        this.outputJsonError.set(null);
        this.serverError.set(null);
      });
    });
  }

  hasUnsavedChanges(): boolean {
    return this.caps().canEdit && this.dirty();
  }

  protected patch(changes: Partial<ToolDraft>): void {
    this.serverError.set(null);
    this.draft.update((d) => ({ ...d, ...changes }));
  }

  protected setName(name: string): void {
    this.nameTouched = true;
    this.patch({ name });
  }

  protected setTitle(title: string): void {
    const changes: Partial<ToolDraft> = { title };
    if (!this.tool() && !this.nameTouched) changes.name = toIdentifier(title);
    this.patch(changes);
  }

  protected setTimeoutSeconds(text: string): void {
    const value = text.trim() === '' ? null : Number(text);
    this.patch({ timeoutSeconds: value === null || Number.isNaN(value) ? null : value });
  }

  protected setInputExtra(key: string, value: unknown): void {
    this.patch({ inputExtras: { ...this.draft().inputExtras, [key]: value } });
  }

  protected setAccess(changes: { required?: boolean; scopes?: string[] }): void {
    const next = { ...this.draft().access, ...changes };
    if (next.required === undefined) delete next.required;
    if (next.scopes === undefined) delete next.scopes;
    this.patch({ access: next });
  }

  protected hintValue(key: keyof ToolAnnotationsSpec): Hint {
    const value = this.draft().annotations?.[key];
    return value === true ? 'yes' : value === false ? 'no' : 'auto';
  }

  protected setHint(key: keyof ToolAnnotationsSpec, value: Hint | ''): void {
    const next: ToolAnnotationsSpec = { ...(this.draft().annotations ?? {}) };
    if (value === 'yes') next[key] = true;
    else if (value === 'no') next[key] = false;
    else delete next[key];
    this.patch({ annotations: Object.keys(next).length ? next : null });
  }

  protected setOutputMode(mode: OutputMode): void {
    const d = this.draft();
    if (mode === d.outputMode) return;
    if (mode === 'object') {
      const fromJson = d.outputJson?.type === 'object' ? splitObjectSchema(d.outputJson) : null;
      this.patch({
        outputMode: 'object',
        outputFields: fromJson?.fields ?? d.outputFields,
        outputExtras: fromJson?.extras ?? d.outputExtras,
      });
    } else if (mode === 'json') {
      this.patch({
        outputMode: 'json',
        outputJson: d.outputJson ??
          outputSchemaOf({ ...d, outputMode: 'object' }) ?? { type: 'object', properties: {} },
      });
    } else {
      this.patch({ outputMode: 'none' });
    }
  }

  protected onInputJson(text: string): void {
    this.inputJsonText.set(text);
    const parsed = parseSchemaText(text);
    if ('error' in parsed) {
      this.inputJsonError.set(parsed.error);
      return;
    }
    if (parsed.schema.type !== 'object') {
      this.inputJsonError.set('The input schema must have "type": "object".');
      return;
    }
    this.inputJsonError.set(null);
    const { fields, extras } = splitObjectSchema(parsed.schema);
    this.patch({ inputFields: fields, inputExtras: extras });
  }

  protected onOutputJson(text: string): void {
    this.outputJsonText.set(text);
    const parsed = parseSchemaText(text);
    if ('error' in parsed) {
      this.outputJsonError.set(parsed.error);
      return;
    }
    this.outputJsonError.set(null);
    if (parsed.schema.type === 'object' && this.draft().outputMode !== 'json') {
      const { fields, extras } = splitObjectSchema(parsed.schema);
      this.patch({ outputMode: 'object', outputFields: fields, outputExtras: extras });
    } else {
      this.patch({ outputMode: 'json', outputJson: parsed.schema });
    }
  }

  protected onKeydown(event: KeyboardEvent): void {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (this.caps().canEdit && (this.dirty() || !this.tool())) this.save();
    }
  }

  protected discard(): void {
    this.draft.set(this.baseline());
    this.changeNote.set('');
    this.attempted.set(false);
    this.serverError.set(null);
  }

  protected loadRevision(spec: ToolSpec): void {
    this.draft.set(draftFromSpec(spec));
    this.changeNote.set('Restore an earlier revision');
    this.tab.set('general');
    this.toast.info('Revision loaded', 'Review the changes and save to restore it.');
  }

  protected async save(): Promise<void> {
    if (this.saving()) return;
    this.attempted.set(true);
    this.serverError.set(null);
    const errors = this.validation().errors;
    const first = Object.keys(errors)[0] as keyof DraftErrors | undefined;
    if (first) {
      this.tab.set(TAB_FOR_ERROR[first]);
      return;
    }
    if (this.inputJsonError() && this.tab() === 'schema') return;
    const existing = this.tool();
    if (this.approvalWillReset()) {
      const ok = await this.confirmService.confirm({
        title: 'Reset approval?',
        message: `${existing?.name} is approved. Saving these changes puts it back to “pending”, and it is left out of generated servers until an admin approves it again.`,
        confirmLabel: 'Save and reset approval',
      });
      if (!ok) return;
    }
    const spec = this.currentSpec();
    this.saving.set(true);
    const request = existing
      ? this.toolsApi.update(this.projectId(), existing.id, spec, this.changeNote())
      : this.toolsApi.create(this.projectId(), spec);
    request.subscribe({
      next: (tool) => {
        this.saving.set(false);
        this.applySaved(tool, !existing);
        if (!existing) {
          this.toast.success(
            `${tool.name} created`,
            tool.approval.status === 'pending'
              ? 'It is waiting for an admin to approve it.'
              : undefined,
          );
        } else {
          this.toast.success(
            'Tool saved',
            `Revision r${tool.revision}${tool.approval.status === 'pending' && existing.approval.status === 'approved' ? ' — approval reset to pending' : ''}`,
          );
        }
      },
      error: (err: unknown) => {
        this.saving.set(false);
        const e = ApiError.from(err);
        this.serverError.set(e);
        if (e.status === 409 || e.fieldError('name')) this.tab.set('general');
      },
    });
  }

  /** Accepts a tool returned by the API as the new saved state. */
  protected applySaved(tool: Tool, created: boolean): void {
    this.tool.set(tool);
    this.changeNote.set('');
    this.attempted.set(false);
    this.nameTouched = true;
    this.siblings.reload();
    this.context.reload();
    this.saved.emit({ tool, created });
  }

  private duplicate(t: Tool): void {
    if (this.dirty()) {
      this.toast.warning('Save or discard your changes first');
      return;
    }
    this.toolsApi.duplicate(this.projectId(), t.id).subscribe({
      next: (copy) => {
        this.toast.success(
          `Duplicated as ${copy.name}`,
          copy.approval.status === 'pending' ? 'The copy needs its own approval.' : undefined,
        );
        this.siblings.reload();
        this.context.reload();
        this.duplicated.emit(copy);
      },
      error: (err: unknown) => this.toast.apiError(err, 'Couldn’t duplicate the tool'),
    });
  }

  private copySpec(t: Tool): void {
    const text = prettyJson(t.spec);
    void navigator.clipboard?.writeText(text).then(
      () =>
        this.toast.success(
          'Tool definition copied',
          'Paste it into another project’s manifest or the bulk import.',
        ),
      () => this.toast.error('Copy failed', 'Your browser blocked clipboard access.'),
    );
  }

  private async remove(t: Tool): Promise<void> {
    const ok = await this.confirmService.confirm({
      title: `Delete ${t.name}?`,
      message:
        'The tool and its revision history are removed. Generated versions that already include it are not changed.',
      confirmLabel: 'Delete tool',
      tone: 'danger',
    });
    if (!ok) return;
    this.toolsApi.delete(this.projectId(), t.id).subscribe({
      next: () => {
        this.toast.success(`${t.name} deleted`);
        this.context.reload();
        this.removed.emit(t);
      },
      error: (err: unknown) => {
        const e = ApiError.from(err);
        this.toast.error(
          e.status === 409 ? 'Other tools depend on this one' : 'Couldn’t delete the tool',
          e.detail,
        );
      },
    });
  }
}

function sameJson(text: string, value: unknown): boolean {
  try {
    return stableStringify(JSON.parse(text)) === stableStringify(value);
  } catch {
    return false;
  }
}

function parseSchemaText(text: string): { schema: SchemaNode } | { error: string } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return { error: `Invalid JSON: ${(e as Error).message}` };
  }
  const problems = validateSchemaNode(value);
  if (problems.length)
    return {
      error: `${problems[0].path}: ${problems[0].message}${problems.length > 1 ? ` (+${problems.length - 1} more)` : ''}`,
    };
  return { schema: value as SchemaNode };
}
