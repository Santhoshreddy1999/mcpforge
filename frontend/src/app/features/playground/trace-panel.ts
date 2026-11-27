import { Component, computed, input, output, signal } from '@angular/core';
import type { TraceEvent } from '../../core/models/api';
import { formatDuration, formatTime } from '../../core/util/format';
import { prettyJson } from '../../core/util/json';
import { BadgeComponent } from '../../shared/ui/badge';
import { CodeBlockComponent } from '../../shared/ui/code/code-block';
import { IconComponent } from '../../shared/ui/icon/icon';
import { IconButtonComponent } from '../../shared/ui/icon-button';

const KIND_TONE: Record<TraceEvent['kind'], 'info' | 'success' | 'neutral' | 'danger'> = {
  request: 'info',
  response: 'success',
  notification: 'neutral',
  error: 'danger',
};

/** JSON-RPC message log of a playground session, newest last. */
@Component({
  selector: 'mf-trace-panel',
  imports: [BadgeComponent, CodeBlockComponent, IconComponent, IconButtonComponent],
  host: { class: 'flex min-h-0 flex-col' },
  template: `
    <header class="flex items-center gap-2 border-b border-line px-3 py-2">
      <mf-icon name="waypoints" class="size-4 text-fg-subtle" />
      <h2 class="mf-panel-title">Trace</h2>
      <span class="text-2xs text-fg-subtle tabular-nums">{{ events().length }} messages</span>
      <span class="ml-auto flex items-center gap-1">
        <button
          mfIconButton
          [icon]="expandAll() ? 'chevrons-up-down' : 'list'"
          [label]="expandAll() ? 'Collapse all' : 'Expand all'"
          size="xs"
          type="button"
          (click)="expandAll.set(!expandAll())"
        ></button>
        <button
          mfIconButton
          icon="trash"
          label="Clear trace"
          size="xs"
          type="button"
          [disabled]="!events().length"
          (click)="cleared.emit()"
        ></button>
      </span>
    </header>
    <ol
      class="min-h-0 flex-1 divide-y divide-line overflow-y-auto"
      aria-label="Trace messages"
      data-testid="trace-events"
    >
      @for (e of events(); track e.seq) {
        <li>
          <details class="group" [open]="expandAll() || null">
            <summary
              class="flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-xs hover:bg-elevated/60"
            >
              <mf-icon
                [name]="e.direction === 'outgoing' ? 'arrow-up-right' : 'arrow-down-left'"
                class="size-3.5 shrink-0"
                [class]="e.direction === 'outgoing' ? 'text-accent-text' : 'text-success'"
              />
              <mf-badge [tone]="tone(e.kind)">{{ e.kind }}</mf-badge>
              <span class="min-w-0 flex-1 truncate font-mono text-fg">{{
                e.method || (e.id !== undefined ? '#' + e.id : '')
              }}</span>
              @if (e.durationMs !== undefined && e.durationMs !== null) {
                <span class="shrink-0 text-2xs text-fg-subtle tabular-nums">{{
                  duration(e.durationMs)
                }}</span>
              }
              <span class="shrink-0 text-2xs text-fg-subtle tabular-nums">{{ time(e.ts) }}</span>
            </summary>
            <div class="px-3 pb-2">
              <mf-code-block
                [code]="json(e.payload)"
                language="json"
                [maxHeight]="280"
                [title]="
                  (e.direction === 'outgoing' ? 'Client → server' : 'Server → client') +
                  (e.id !== undefined ? ' · id ' + e.id : '')
                "
              />
            </div>
          </details>
        </li>
      } @empty {
        <li class="px-4 py-8 text-center text-xs text-fg-subtle">
          Messages between MCPForge and the server appear here — initialize, tools/list, tools/call
          and their responses.
        </li>
      }
    </ol>
    <p class="border-t border-line px-3 py-2 text-2xs text-fg-subtle">
      Header values and secret-looking fields are redacted.
    </p>
  `,
})
export class TracePanelComponent {
  readonly events = input.required<TraceEvent[]>();
  readonly cleared = output<void>();

  protected readonly expandAll = signal(false);
  protected readonly time = (iso: string) => formatTime(iso);
  protected readonly duration = formatDuration;
  protected readonly count = computed(() => this.events().length);

  protected tone(kind: TraceEvent['kind']) {
    return KIND_TONE[kind];
  }

  protected json(payload: unknown): string {
    return prettyJson(payload);
  }
}
