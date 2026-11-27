import {
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { map, switchMap, timer } from 'rxjs';
import { ServersApi } from '../../../core/api/servers.api';
import type { LogLine } from '../../../core/models/api';
import { formatTime } from '../../../core/util/format';
import { CheckboxComponent } from '../../../shared/ui/form/checkbox';
import { InputComponent } from '../../../shared/ui/form/input';
import { SelectComponent, type SelectOption } from '../../../shared/ui/form/select';
import { IconButtonComponent } from '../../../shared/ui/icon-button';
import { ErrorStateComponent } from '../../../shared/ui/states';

type StreamFilter = 'all' | LogLine['stream'];
const STREAMS: SelectOption<StreamFilter>[] = [
  { value: 'all', label: 'All streams' },
  { value: 'stdout', label: 'stdout' },
  { value: 'stderr', label: 'stderr' },
  { value: 'system', label: 'system' },
];
const TAILS: SelectOption<string>[] = ['200', '500', '2000'].map((n) => ({
  value: n,
  label: `Last ${n} lines`,
}));
const POLL_MS = 4000;

@Component({
  selector: 'mf-server-logs',
  imports: [
    CheckboxComponent,
    InputComponent,
    SelectComponent,
    IconButtonComponent,
    ErrorStateComponent,
  ],
  template: `
    <div class="mb-3 flex flex-wrap items-center gap-2">
      <mf-input
        class="min-w-48 flex-1"
        icon="search"
        ariaLabel="Filter log lines"
        placeholder="Filter lines…"
        [(value)]="query"
        [clearable]="true"
      />
      <mf-select class="w-36" size="sm" ariaLabel="Stream" [options]="streams" [(value)]="stream" />
      <mf-select class="w-40" size="sm" ariaLabel="Lines" [options]="tails" [(value)]="tail" />
      @if (live()) {
        <mf-checkbox [(checked)]="follow">Follow</mf-checkbox>
      }
      <button
        mfIconButton
        icon="refresh-cw"
        label="Refresh logs"
        type="button"
        [loading]="logs.isLoading()"
        (click)="logs.reload()"
      ></button>
    </div>
    @if (logs.error()) {
      <mf-error-state
        [compact]="true"
        [error]="logs.error()"
        title="Logs couldn’t be loaded"
        (retry)="logs.reload()"
      />
    } @else {
      <div
        #scroller
        class="h-[420px] overflow-auto rounded-lg border border-line bg-code py-2 font-mono text-[12px] leading-[1.6]"
        role="log"
        aria-label="Server logs"
        aria-live="off"
        data-testid="server-logs"
      >
        @for (line of visible(); track $index) {
          <div class="flex gap-3 px-3 hover:bg-white/3" [class]="streamClass(line.stream)">
            <span class="shrink-0 text-fg-subtle/70 tabular-nums select-none">{{
              time(line.ts)
            }}</span>
            <span class="w-12 shrink-0 text-fg-subtle/70 select-none">{{ line.stream }}</span>
            <span class="min-w-0 break-all whitespace-pre-wrap">{{ line.message }}</span>
          </div>
        } @empty {
          <p class="px-3 py-6 text-center text-fg-subtle">
            {{
              logs.hasValue()
                ? query() || stream() !== 'all'
                  ? 'No lines match the filter.'
                  : 'No output yet.'
                : 'Loading logs…'
            }}
          </p>
        }
      </div>
      <p class="mt-2 text-2xs text-fg-subtle">
        Secrets and credential values are redacted before logs leave the runtime.
      </p>
    }
  `,
})
export class ServerLogsComponent {
  private readonly api = inject(ServersApi);

  readonly projectId = input.required<string>();
  readonly serverId = input.required<string>();
  /** Poll for new lines while the server is running. */
  readonly live = input(false);

  protected readonly streams = STREAMS;
  protected readonly tails = TAILS;
  protected readonly query = signal('');
  protected readonly stream = signal<StreamFilter>('all');
  protected readonly tail = signal('500');
  protected readonly follow = signal(true);
  protected readonly time = (iso: string) => formatTime(iso);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');

  protected readonly logs = rxResource({
    params: () => ({
      projectId: this.projectId(),
      serverId: this.serverId(),
      tail: Number(this.tail()),
      poll: this.live() && this.follow(),
    }),
    stream: ({ params }) => {
      const load = () =>
        this.api.logs(params.projectId, params.serverId, params.tail).pipe(map((r) => r.lines));
      return params.poll ? timer(0, POLL_MS).pipe(switchMap(load)) : load();
    },
  });
  protected readonly visible = computed(() => {
    const lines = this.logs.hasValue() ? this.logs.value() : [];
    const q = this.query().trim().toLowerCase();
    const s = this.stream();
    return lines.filter(
      (l) => (s === 'all' || l.stream === s) && (!q || l.message.toLowerCase().includes(q)),
    );
  });

  constructor() {
    afterRenderEffect({
      write: () => {
        this.visible();
        const el = this.scroller()?.nativeElement;
        if (el && this.follow()) el.scrollTop = el.scrollHeight;
      },
    });
  }

  protected streamClass(stream: LogLine['stream']): string {
    return stream === 'stderr' ? 'text-danger' : stream === 'system' ? 'text-info' : 'text-fg';
  }
}
