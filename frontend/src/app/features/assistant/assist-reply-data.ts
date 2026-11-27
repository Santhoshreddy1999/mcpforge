import { Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiError } from '../../core/api/api-error';
import { ToolsApi } from '../../core/api/tools.api';
import { ProjectContextService } from '../../core/context/project-context.service';
import type { Tool } from '../../core/models/api';
import type { SchemaNode, ToolSpec, ToolTestCase } from '../../core/models/manifest';
import { ToastService } from '../../core/notify/toast.service';
import { prettyJson } from '../../core/util/json';
import { BadgeComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CodeBlockComponent } from '../../shared/ui/code/code-block';
import { ConfirmService } from '../../shared/ui/dialog/confirm';
import { emptyDraft, specFromDraft } from '../tools/editor/tool-draft';
import { ToolHandoffService } from '../tools/tool-handoff.service';
import type { ChatEntry } from './assistant-session.service';

interface Suggestion {
  title: string;
  detail?: string;
}

function asTestCases(tests: Record<string, unknown>[] | undefined): ToolTestCase[] | null {
  if (!tests?.length) return null;
  const cases = tests.filter(
    (t) =>
      typeof t['name'] === 'string' &&
      (t['input'] === undefined || (typeof t['input'] === 'object' && t['input'] !== null)),
  );
  return cases.length === tests.length ? (cases as unknown as ToolTestCase[]) : null;
}

function suggestionOf(item: Record<string, unknown>): Suggestion {
  const pick = (...keys: string[]) =>
    keys.map((k) => item[k]).find((v): v is string => typeof v === 'string' && !!v.trim());
  return {
    title: pick('title', 'name', 'type', 'integration', 'key') ?? prettyJson(item),
    detail: pick('description', 'reason', 'detail', 'why'),
  };
}

/** Structured output of an assistant reply, with actions that apply it to the project. */
@Component({
  selector: 'mf-assist-reply-data',
  imports: [BadgeComponent, ButtonComponent, CodeBlockComponent],
  host: { class: 'block space-y-3' },
  template: `
    @let d = entry().data;
    @if (d?.tool; as tool) {
      <section
        class="rounded-lg border border-accent/30 bg-accent/5 p-3"
        aria-label="Generated tool"
        data-testid="assist-tool"
      >
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-mono text-[13px] font-semibold text-fg">{{ tool.name }}</span>
          <mf-badge
            [tone]="
              tool.operation === 'read' || !tool.operation
                ? 'info'
                : tool.operation === 'write'
                  ? 'warning'
                  : 'danger'
            "
            >{{ tool.operation ?? 'read' }}</mf-badge
          >
          <mf-badge [mono]="true">{{ tool.handler.type }}</mf-badge>
        </div>
        <p class="mt-1 text-xs text-fg-muted">{{ tool.description }}</p>
        <div class="mt-3 flex flex-wrap gap-2">
          <button
            mfButton
            size="sm"
            variant="primary"
            icon="square-pen"
            type="button"
            [disabled]="!projectId()"
            (click)="reviewTool(tool)"
            data-testid="apply-tool"
          >
            Review &amp; add to project
          </button>
          <button
            mfButton
            size="sm"
            variant="ghost"
            icon="braces"
            type="button"
            (click)="showToolJson.set(!showToolJson())"
          >
            {{ showToolJson() ? 'Hide JSON' : 'Show JSON' }}
          </button>
        </div>
        @if (!projectId()) {
          <p class="mt-2 text-2xs text-fg-subtle">Select a project to add this tool.</p>
        }
        @if (showToolJson()) {
          <mf-code-block class="mt-3 block" [code]="json(tool)" language="json" [maxHeight]="320" />
        }
      </section>
    }

    @if (d?.schema; as schema) {
      <section aria-label="Generated schema" data-testid="assist-schema">
        <mf-code-block
          [code]="json(schema)"
          language="json"
          title="JSON Schema"
          [maxHeight]="320"
        />
        <div class="mt-2 flex flex-wrap gap-2">
          @if (entry().toolName && isObjectSchema(schema)) {
            <button
              mfButton
              size="sm"
              variant="primary"
              icon="check"
              type="button"
              [loading]="busy()"
              [disabled]="!projectId()"
              (click)="applySchema(schema)"
              data-testid="apply-schema"
            >
              Use as input of {{ entry().toolName }}
            </button>
          }
          @if (isObjectSchema(schema)) {
            <button
              mfButton
              size="sm"
              [variant]="entry().toolName ? 'ghost' : 'primary'"
              icon="plus"
              type="button"
              [disabled]="!projectId()"
              (click)="newToolWithSchema(schema)"
            >
              Create a tool with it
            </button>
          }
        </div>
      </section>
    }

    @if (d?.description; as description) {
      <section
        class="rounded-lg border border-line bg-elevated/40 p-3"
        aria-label="Suggested description"
      >
        <p class="mf-overline mb-1">Suggested description</p>
        <p class="text-[13px] whitespace-pre-line text-fg">{{ description }}</p>
        @if (entry().toolName) {
          <button
            mfButton
            class="mt-2"
            size="sm"
            variant="primary"
            icon="check"
            type="button"
            [loading]="busy()"
            [disabled]="!projectId()"
            (click)="applyDescription(description)"
            data-testid="apply-description"
          >
            Apply to {{ entry().toolName }}
          </button>
        }
      </section>
    }

    @if (d?.tests?.length) {
      <section aria-label="Generated tests">
        <mf-code-block
          [code]="json(d!.tests)"
          language="json"
          [title]="d!.tests!.length + ' test cases'"
          [maxHeight]="320"
        />
        @if (entry().toolName && testCases()) {
          <button
            mfButton
            class="mt-2"
            size="sm"
            variant="primary"
            icon="plus"
            type="button"
            [loading]="busy()"
            [disabled]="!projectId()"
            (click)="addTests()"
          >
            Add to {{ entry().toolName }}’s tests
          </button>
        }
      </section>
    }

    @if (suggestions().length) {
      <section aria-label="Suggestions">
        <p class="mf-overline mb-1.5">Suggestions</p>
        <ul class="space-y-1.5">
          @for (s of suggestions(); track $index) {
            <li class="rounded-md border border-line px-3 py-2">
              <p class="text-[13px] font-medium text-fg">{{ s.title }}</p>
              @if (s.detail) {
                <p class="mt-0.5 text-xs text-fg-muted">{{ s.detail }}</p>
              }
            </li>
          }
        </ul>
        @if (projectId()) {
          <button
            mfButton
            class="mt-2"
            size="sm"
            variant="ghost"
            icon="plug"
            type="button"
            (click)="openIntegrations()"
          >
            Open integrations
          </button>
        }
      </section>
    }
  `,
})
export class AssistReplyDataComponent {
  private readonly tools = inject(ToolsApi);
  private readonly handoff = inject(ToolHandoffService);
  private readonly router = inject(Router);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  private readonly context = inject(ProjectContextService);

  readonly entry = input.required<ChatEntry>();

  protected readonly projectId = computed(() => this.entry().projectId ?? null);
  protected readonly showToolJson = signal(false);
  protected readonly busy = signal(false);
  protected readonly testCases = computed(() => asTestCases(this.entry().data?.tests));
  protected readonly suggestions = computed(() =>
    (this.entry().data?.suggestions ?? []).map(suggestionOf),
  );

  protected json(value: unknown): string {
    return prettyJson(value);
  }

  protected isObjectSchema(schema: Record<string, unknown>): boolean {
    return schema['type'] === 'object';
  }

  protected reviewTool(tool: ToolSpec): void {
    const projectId = this.projectId();
    if (!projectId) return;
    this.handoff.offer(projectId, tool);
    void this.router.navigate(['/projects', projectId, 'builder', 'tools', 'new']);
  }

  protected newToolWithSchema(schema: Record<string, unknown>): void {
    const projectId = this.projectId();
    if (!projectId) return;
    const language = this.context.current()?.language === 'typescript' ? 'typescript' : 'python';
    this.handoff.offer(projectId, {
      ...specFromDraft(emptyDraft(language)),
      input: schema as unknown as SchemaNode,
    });
    void this.router.navigate(['/projects', projectId, 'builder', 'tools', 'new']);
  }

  protected applySchema(schema: Record<string, unknown>): void {
    void this.updateTool(
      (spec) => ({ ...spec, input: schema as unknown as SchemaNode }),
      'Replace the input schema?',
      'Generated servers validate calls against the new schema. Changing the input of an approved write tool sends it back for approval.',
      'Input schema updated',
    );
  }

  protected applyDescription(description: string): void {
    void this.updateTool(
      (spec) => ({ ...spec, description }),
      'Replace the description?',
      'Clients see the new description the next time they list tools.',
      'Description updated',
    );
  }

  protected addTests(): void {
    const cases = this.testCases();
    if (!cases) return;
    void this.updateTool(
      (spec) => {
        const existing = spec.tests ?? [];
        const taken = new Set(existing.map((t) => t.name));
        return { ...spec, tests: [...existing, ...cases.filter((c) => !taken.has(c.name))] };
      },
      `Add ${cases.length} test cases?`,
      'They run with the tool’s mock data in generated test suites. Cases with an existing name are skipped.',
      'Tests added',
    );
  }

  protected openIntegrations(): void {
    void this.router.navigate(['/integrations'], { queryParams: { project: this.projectId() } });
  }

  private async updateTool(
    change: (spec: ToolSpec) => ToolSpec,
    title: string,
    message: string,
    success: string,
  ): Promise<void> {
    const projectId = this.projectId();
    const name = this.entry().toolName;
    if (!projectId || !name) return;
    if (
      !(await this.confirm.confirm({
        title,
        message: `${message}`,
        confirmLabel: 'Apply',
        details: [`Tool: ${name}`],
      }))
    )
      return;
    this.busy.set(true);
    try {
      const list = await firstValueFrom(this.tools.list(projectId));
      const tool: Tool | undefined = list.find((t) => t.name === name);
      if (!tool) {
        this.toast.error('Tool not found', `${name} no longer exists in this project.`);
        return;
      }
      const updated = await firstValueFrom(
        this.tools.update(projectId, tool.id, change(tool.spec), 'Applied from the AI assistant'),
      );
      this.toast.success(success, `${updated.name} · revision ${updated.revision}`);
    } catch (err: unknown) {
      const e = ApiError.from(err);
      if (!e.notified) this.toast.error(e.title, e.detail);
    } finally {
      this.busy.set(false);
    }
  }
}
