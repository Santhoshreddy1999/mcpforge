import { Component, computed, inject, input, linkedSignal, model } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ServersApi } from '../../../core/api/servers.api';
import type { ClientConfig } from '../../../core/models/api';
import { ToastService } from '../../../core/notify/toast.service';
import { CodeBlockComponent } from '../../../shared/ui/code/code-block';
import type { CodeLanguage } from '../../../shared/ui/code/highlight';
import { SkeletonComponent } from '../../../shared/ui/misc';
import { EmptyStateComponent, ErrorStateComponent } from '../../../shared/ui/states';
import {
  SegmentedComponent,
  TabsComponent,
  type SegmentOption,
  type TabItem,
} from '../../../shared/ui/tabs';
import { markClientConnected } from '../client-connected';

export type ConfigMode = 'remote' | 'local';

const MODES: SegmentOption<ConfigMode>[] = [
  { value: 'remote', label: 'Remote (HTTP)', icon: 'globe' },
  { value: 'local', label: 'Local (stdio)', icon: 'square-terminal' },
];

/** Copy-paste configuration for MCP clients, for the running sandbox (remote) or a local checkout (stdio). */
@Component({
  selector: 'mf-client-configs',
  imports: [
    CodeBlockComponent,
    SkeletonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    SegmentedComponent,
    TabsComponent,
  ],
  template: `
    <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
      <mf-segmented [options]="modes" [(value)]="mode" label="Connection mode" />
      <p class="text-xs text-fg-subtle">
        @if (mode() === 'remote') {
          Points the client at the sandbox URL. Works while the server is running.
        } @else {
          The client launches the generated server itself — download the code first.
        }
      </p>
    </div>
    @if (configs.error()) {
      <mf-error-state [compact]="true" [error]="configs.error()" (retry)="configs.reload()" />
    } @else if (!configs.hasValue()) {
      <mf-skeleton class="h-40 w-full" />
    } @else if (!configs.value().length) {
      <mf-empty-state
        [compact]="true"
        icon="plug"
        title="No client configurations"
        [description]="
          mode() === 'remote'
            ? 'Start the server to get a URL clients can connect to.'
            : 'Generate a version first.'
        "
      />
    } @else {
      <mf-tabs [tabs]="clientTabs()" [(active)]="client" variant="pills" label="MCP clients" />
      @if (current(); as c) {
        <div class="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]" data-testid="client-config">
          <mf-code-block
            [code]="c.content"
            [language]="language(c)"
            [title]="c.fileName ?? c.title"
            copyLabel="Copy configuration"
            [maxHeight]="360"
            (copied)="onCopied(c)"
          />
          <ol class="list-decimal space-y-2 pl-5 text-[13px] leading-relaxed text-fg-muted">
            @for (step of c.instructions; track $index) {
              <li>{{ step }}</li>
            }
          </ol>
        </div>
      }
    }
  `,
})
export class ClientConfigsComponent {
  private readonly api = inject(ServersApi);
  private readonly toast = inject(ToastService);

  readonly projectId = input.required<string>();
  readonly serverId = input<string | undefined>();
  readonly mode = model<ConfigMode>('remote');

  protected readonly modes = MODES;
  protected readonly configs = rxResource({
    params: () => ({ projectId: this.projectId(), serverId: this.serverId(), mode: this.mode() }),
    stream: ({ params }) => this.api.clientConfigs(params.projectId, params.mode, params.serverId),
  });
  protected readonly clientTabs = computed<TabItem[]>(() =>
    this.configs.hasValue()
      ? this.configs.value().map((c) => ({ id: c.client, label: c.title }))
      : [],
  );
  protected readonly client = linkedSignal<ClientConfig[], string>({
    source: () => (this.configs.hasValue() ? this.configs.value() : []),
    computation: (list, previous) =>
      previous && list.some((c) => c.client === previous.value)
        ? previous.value
        : (list.find((c) => c.client === 'cursor')?.client ?? list[0]?.client ?? ''),
  });
  protected readonly current = computed(() =>
    this.configs.hasValue()
      ? (this.configs.value().find((c) => c.client === this.client()) ?? null)
      : null,
  );

  protected language(c: ClientConfig): CodeLanguage {
    return c.format === 'shell' ? 'bash' : c.format;
  }

  protected onCopied(c: ClientConfig): void {
    markClientConnected(this.projectId());
    this.toast.success(
      `${c.title} configuration copied`,
      c.fileName ? `Paste it into ${c.fileName}.` : undefined,
    );
  }
}
