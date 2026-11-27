import { Component, computed, input, signal } from '@angular/core';
import type { ExecutionResult } from '../../core/models/api';
import { formatDuration } from '../../core/util/format';
import { prettyJson } from '../../core/util/json';
import { BadgeComponent } from '../ui/badge';
import { CalloutComponent } from '../ui/card';
import { CodeBlockComponent } from '../ui/code/code-block';
import { SegmentedComponent, type SegmentOption } from '../ui/tabs';

type View = 'content' | 'structured' | 'raw';

interface Block {
  kind: 'text' | 'json' | 'image' | 'resource' | 'other';
  text?: string;
  src?: string;
  label?: string;
}

const SAFE_IMAGE = /^image\/(png|jpe?g|gif|webp|svg\+xml)$/;

function textBlock(text: string, label?: string): Block {
  const trimmed = text.trim();
  if ((trimmed.startsWith('{') || trimmed.startsWith('[')) && trimmed.length < 500_000) {
    try {
      return { kind: 'json', text: prettyJson(JSON.parse(trimmed)), label };
    } catch {
      /* plain text that merely looks like JSON */
    }
  }
  return { kind: 'text', text, label };
}

function toBlocks(content: Record<string, unknown>[]): Block[] {
  return content.map((block): Block => {
    const type = block['type'];
    if (type === 'text' && typeof block['text'] === 'string') return textBlock(block['text']);
    if (
      type === 'image' &&
      typeof block['data'] === 'string' &&
      SAFE_IMAGE.test(String(block['mimeType']))
    ) {
      return {
        kind: 'image',
        src: `data:${block['mimeType']};base64,${block['data']}`,
        label: String(block['mimeType']),
      };
    }
    if (type === 'resource' || type === 'resource_link') {
      const resource = (block['resource'] ?? block) as Record<string, unknown>;
      const text = typeof resource['text'] === 'string' ? resource['text'] : prettyJson(resource);
      return { kind: 'resource', text, label: String(resource['uri'] ?? 'resource') };
    }
    return { kind: 'other', text: prettyJson(block), label: String(type ?? 'block') };
  });
}

/** Blocks for raw `resources/read` (`contents`) and `prompts/get` (`messages`) results. */
function rawBlocks(raw: unknown): Block[] {
  if (!raw || typeof raw !== 'object') return [];
  const record = raw as Record<string, unknown>;
  if (Array.isArray(record['contents'])) {
    return (record['contents'] as Record<string, unknown>[]).map((item): Block => {
      const label = [item['uri'], item['mimeType']]
        .filter((v) => typeof v === 'string')
        .join(' · ');
      if (typeof item['text'] === 'string') return textBlock(item['text'], label);
      if (typeof item['blob'] === 'string') {
        const mime = String(item['mimeType'] ?? '');
        if (SAFE_IMAGE.test(mime))
          return { kind: 'image', src: `data:${mime};base64,${item['blob']}`, label: mime };
        return {
          kind: 'other',
          text: `Binary content, ${Math.round((item['blob'].length * 3) / 4)} bytes (base64 in the raw view)`,
          label,
        };
      }
      return { kind: 'other', text: prettyJson(item), label };
    });
  }
  if (Array.isArray(record['messages'])) {
    return (record['messages'] as Record<string, unknown>[]).map((message): Block => {
      const role = String(message['role'] ?? 'message');
      const content = message['content'] as Record<string, unknown> | undefined;
      if (content && content['type'] === 'text' && typeof content['text'] === 'string')
        return { kind: 'text', text: content['text'], label: role };
      return { kind: 'other', text: prettyJson(content ?? message), label: role };
    });
  }
  return [];
}

/** Renders an MCP execution result: content blocks, structured output and the raw payload. */
@Component({
  selector: 'mf-execution-result',
  imports: [BadgeComponent, CalloutComponent, CodeBlockComponent, SegmentedComponent],
  host: { class: 'block' },
  template: `
    @let r = result();
    <div class="flex flex-wrap items-center gap-2" data-testid="execution-result">
      @if (r.ok && !r.isError) {
        <mf-badge tone="success" icon="circle-check">Success</mf-badge>
      } @else if (r.isError) {
        <mf-badge tone="danger" icon="circle-x">Tool reported an error</mf-badge>
      } @else {
        <mf-badge tone="danger" icon="circle-x">Failed</mf-badge>
      }
      <span class="font-mono text-xs text-fg-muted">{{ duration() }}</span>
      <mf-segmented class="ml-auto" label="Result view" [options]="views()" [(value)]="view" />
    </div>

    @if (r.error; as e) {
      <mf-callout tone="danger" class="mt-3" [title]="e.code">{{ e.message }}</mf-callout>
    }

    <div class="mt-3 space-y-3">
      @switch (view()) {
        @case ('content') {
          @for (block of blocks(); track $index) {
            @switch (block.kind) {
              @case ('image') {
                <figure class="overflow-hidden rounded-md border border-line bg-code p-2">
                  <img
                    [src]="block.src"
                    [alt]="'Image returned by the tool (' + block.label + ')'"
                    class="max-h-80 rounded-sm"
                  />
                </figure>
              }
              @case ('json') {
                <mf-code-block
                  [code]="block.text!"
                  [title]="block.label ?? null"
                  language="json"
                  [maxHeight]="360"
                />
              }
              @case ('text') {
                <mf-code-block
                  [code]="block.text!"
                  [title]="block.label ?? null"
                  language="text"
                  [wrap]="true"
                  [maxHeight]="360"
                />
              }
              @default {
                <mf-code-block
                  [code]="block.text!"
                  [title]="block.label ?? null"
                  language="json"
                  [maxHeight]="300"
                />
              }
            }
          } @empty {
            <p class="text-xs text-fg-subtle">The result has no content blocks.</p>
          }
        }
        @case ('structured') {
          <mf-code-block [code]="structured()" language="json" [maxHeight]="400" />
        }
        @case ('raw') {
          <mf-code-block [code]="raw()" language="json" [maxHeight]="400" />
        }
      }
    </div>
  `,
})
export class ExecutionResultComponent {
  readonly result = input.required<ExecutionResult>();

  protected readonly view = signal<View>('content');
  protected readonly blocks = computed(() => {
    const r = this.result();
    return r.content?.length ? toBlocks(r.content) : rawBlocks(r.result);
  });
  protected readonly duration = computed(() => formatDuration(this.result().durationMs));
  protected readonly structured = computed(() =>
    prettyJson(this.result().structuredContent ?? this.result().result ?? null),
  );
  protected readonly raw = computed(() => prettyJson(this.result()));
  protected readonly views = computed<SegmentOption<View>[]>(() => {
    const r = this.result();
    const options: SegmentOption<View>[] = [{ value: 'content', label: 'Content' }];
    if (r.structuredContent !== undefined || r.result !== undefined)
      options.push({
        value: 'structured',
        label: r.structuredContent !== undefined ? 'Structured' : 'Result',
      });
    options.push({ value: 'raw', label: 'Raw' });
    return options;
  });
}
