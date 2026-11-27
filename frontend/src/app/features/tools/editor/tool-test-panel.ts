import { Component, computed, inject, input, linkedSignal, signal, viewChild } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ApiError } from '../../../core/api/api-error';
import { ServersApi } from '../../../core/api/servers.api';
import { ToolsApi } from '../../../core/api/tools.api';
import type { ExecutionResult, Tool } from '../../../core/models/api';
import { serverStatusView } from '../../../core/util/status';
import { ExecutionResultComponent } from '../../../shared/mcp/execution-result';
import { SchemaFormComponent } from '../../../shared/schema/schema-form.component';
import type { JsonSchema } from '../../../shared/schema/validator';
import { StatusDotComponent } from '../../../shared/ui/badge';
import { ButtonComponent } from '../../../shared/ui/button';
import { CalloutComponent } from '../../../shared/ui/card';
import { SelectComponent, type SelectOption } from '../../../shared/ui/form/select';

/** Runs a saved tool against the sandbox server of an environment (`POST /tools/{id}/test`). */
@Component({
  selector: 'mf-tool-test-panel',
  imports: [
    RouterLink,
    SchemaFormComponent,
    ExecutionResultComponent,
    StatusDotComponent,
    ButtonComponent,
    CalloutComponent,
    SelectComponent,
  ],
  host: { class: 'block space-y-4' },
  template: `
    @let t = tool();
    <div class="flex flex-wrap items-end gap-3">
      <mf-select
        class="min-w-48 flex-1"
        label="Run against"
        [options]="environmentOptions()"
        [(value)]="environment"
        size="sm"
      />
      @if (selectedServer(); as s) {
        <span class="mb-2 inline-flex items-center gap-1.5 text-xs text-fg-muted">
          <mf-status-dot
            [tone]="statusView(s.status).tone"
            [pulse]="!!statusView(s.status).pulse"
          />
          {{ statusView(s.status).label }}
          @if (s.currentVersion; as v) {
            <span class="font-mono text-fg-subtle">v{{ v.semver }}</span>
          }
        </span>
      }
    </div>

    @if (!servers.isLoading() && !runningSelected()) {
      <mf-callout tone="info" title="Start a sandbox server to test">
        Tests call the generated server, so the {{ environment() || 'development' }} server must be
        running a version that includes this tool.
        <div class="mt-2">
          <a
            mfButton
            size="sm"
            icon="play"
            [routerLink]="['/projects', projectId(), 'builder', 'server']"
            >Open server controls</a
          >
        </div>
      </mf-callout>
    } @else if (!t.registered) {
      <mf-callout tone="warning" title="Not registered in generated servers">
        {{
          t.enabled
            ? 'This tool is waiting for approval, so generated servers leave it out until an admin approves it.'
            : 'This tool is disabled, so generated servers leave it out.'
        }}
      </mf-callout>
    }

    <mf-schema-form
      #form
      [schema]="schema()"
      [(value)]="args"
      [showErrors]="attempted()"
      [rawHeight]="200"
    />

    @if (t.spec.examples?.length) {
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="text-xs text-fg-subtle">Examples:</span>
        @for (ex of t.spec.examples; track $index) {
          <button mfButton size="xs" variant="ghost" type="button" (click)="useExample($index)">
            {{ ex.description || 'Example ' + ($index + 1) }}
          </button>
        }
      </div>
    }

    <div class="flex items-center justify-end gap-2">
      <button
        mfButton
        variant="primary"
        icon="play"
        [loading]="running()"
        (click)="run()"
        data-testid="run-tool-test"
      >
        Run test
      </button>
    </div>

    @if (error(); as e) {
      <mf-callout tone="danger" [title]="e.title">
        {{ e.detail }}
        @if (e.code === 'server_not_running') {
          <a class="mf-link ml-1" [routerLink]="['/projects', projectId(), 'builder', 'server']"
            >Start the server</a
          >
        }
      </mf-callout>
    }
    @if (result(); as r) {
      <mf-execution-result [result]="r" />
    }
  `,
})
export class ToolTestPanelComponent {
  private readonly toolsApi = inject(ToolsApi);
  private readonly serversApi = inject(ServersApi);

  readonly projectId = input.required<string>();
  readonly tool = input.required<Tool>();

  private readonly form = viewChild.required<SchemaFormComponent>('form');

  protected readonly servers = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.serversApi.list(params),
    defaultValue: [],
  });

  protected readonly environmentOptions = computed<SelectOption<string>[]>(() => {
    const list = this.servers.value() ?? [];
    const options = list.map((s) => ({
      value: s.environment,
      label: `${s.environment} — ${serverStatusView(s.status).label.toLowerCase()}`,
    }));
    if (!options.some((o) => o.value === 'development'))
      options.unshift({ value: 'development', label: 'development — not started' });
    return options;
  });
  protected readonly environment = linkedSignal<string>(() => {
    const running = (this.servers.value() ?? []).find((s) => s.status === 'RUNNING');
    return running?.environment ?? 'development';
  });
  protected readonly selectedServer = computed(
    () => (this.servers.value() ?? []).find((s) => s.environment === this.environment()) ?? null,
  );
  protected readonly runningSelected = computed(() => this.selectedServer()?.status === 'RUNNING');

  protected readonly schema = computed(
    () => (this.tool().spec.input ?? { type: 'object', properties: {} }) as unknown as JsonSchema,
  );
  protected readonly args = linkedSignal<string, Record<string, unknown>>({
    source: () => this.tool().id,
    computation: () => ({}),
  });
  protected readonly attempted = signal(false);
  protected readonly running = signal(false);
  protected readonly result = signal<ExecutionResult | null>(null);
  protected readonly error = signal<ApiError | null>(null);
  protected readonly statusView = serverStatusView;

  protected useExample(index: number): void {
    const example = this.tool().spec.examples?.[index];
    if (example?.input) this.args.set(structuredClone(example.input));
  }

  protected run(): void {
    this.attempted.set(true);
    const form = this.form();
    if (!form.valid()) return;
    this.running.set(true);
    this.error.set(null);
    this.toolsApi
      .test(this.projectId(), this.tool().id, form.payload(), this.environment() || undefined)
      .subscribe({
        next: (result) => {
          this.running.set(false);
          this.result.set(result);
        },
        error: (err: unknown) => {
          this.running.set(false);
          this.result.set(null);
          this.error.set(ApiError.from(err));
        },
      });
  }
}
