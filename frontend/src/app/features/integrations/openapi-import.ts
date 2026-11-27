import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { ApiError } from '../../core/api/api-error';
import { IntegrationsApi } from '../../core/api/integrations.api';
import type { ApplyImportResponse, ImportPreview } from '../../core/models/api';
import { ToastService } from '../../core/notify/toast.service';
import { integrationEnv } from '../../core/util/env-names';
import { formatBytes } from '../../core/util/format';
import { BadgeComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CalloutComponent } from '../../shared/ui/card';
import { DialogLayoutComponent } from '../../shared/ui/dialog/dialog-layout';
import { guardDialogClose } from '../../shared/ui/dialog/guarded-close';
import { InputComponent } from '../../shared/ui/form/input';
import { TextareaComponent } from '../../shared/ui/form/textarea';
import { IconComponent } from '../../shared/ui/icon/icon';
import { SegmentedComponent, type SegmentOption } from '../../shared/ui/tabs';
import { ImportReviewComponent } from './import-review';

export interface OpenApiImportData {
  projectId: string;
  existingToolNames: string[];
  takenKeys: string[];
}

type Source = 'url' | 'paste' | 'file';
const SOURCES: SegmentOption<Source>[] = [
  { value: 'url', label: 'From URL', icon: 'link' },
  { value: 'paste', label: 'Paste', icon: 'clipboard-paste' },
  { value: 'file', label: 'Upload', icon: 'file-up' },
];
const MAX_SPEC_BYTES = 5 * 1024 * 1024;

/** Two-step OpenAPI import: fetch a preview (nothing saved), then apply the selected operations. */
@Component({
  selector: 'mf-openapi-import',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CalloutComponent,
    DialogLayoutComponent,
    InputComponent,
    TextareaComponent,
    IconComponent,
    SegmentedComponent,
    ImportReviewComponent,
  ],
  template: `
    <mf-dialog
      title="Import from OpenAPI"
      [description]="
        preview()
          ? 'Pick the operations to turn into tools.'
          : 'Turn an OpenAPI 3 or Swagger 2 document into a REST integration and tools.'
      "
    >
      @if (error(); as e) {
        <mf-callout tone="danger" [title]="e.title" class="mb-4" data-testid="openapi-error">{{
          e.detail
        }}</mf-callout>
      }
      @if (preview(); as p) {
        @if (p.integration; as integ) {
          <div class="mb-4 rounded-lg border border-line bg-surface p-3">
            <div class="flex flex-wrap items-center gap-2">
              <mf-icon name="globe" class="size-4 text-fg-subtle" />
              <span class="text-[13px] font-medium text-fg">{{ integ.name }}</span>
              <span class="font-mono text-2xs text-fg-subtle">{{ integ.id }}</span>
              @if (keyTaken()) {
                <mf-badge tone="warning">key in use</mf-badge>
              }
            </div>
            @if (integ.type === 'rest') {
              <p class="mt-1 truncate font-mono text-xs text-fg-muted">{{ integ.baseUrl }}</p>
            }
            <p class="mt-2 text-xs text-fg-subtle">
              Reads
              @for (v of env(); track v.name; let last = $last) {
                <code class="font-mono text-fg-muted">{{ v.name }}</code>{{ last ? '.' : ', ' }}
              }
            </p>
          </div>
          @if (keyTaken()) {
            <mf-callout tone="warning" class="mb-4"
              >An integration with the key “{{ integ.id }}” already exists. Go back and choose
              another integration key, or the import will be rejected.</mf-callout
            >
          }
        }
        <mf-import-review #review [preview]="p" [existingToolNames]="data.existingToolNames" />
      } @else {
        <div class="space-y-4">
          <mf-segmented [options]="sources" [(value)]="source" label="Specification source" />
          @switch (source()) {
            @case ('url') {
              <mf-input
                label="Specification URL"
                type="url"
                [mono]="true"
                [(value)]="url"
                placeholder="https://petstore3.swagger.io/api/v3/openapi.json"
                hint="Must be publicly reachable — private and loopback addresses are blocked."
                data-testid="openapi-url"
              />
            }
            @case ('paste') {
              <mf-textarea
                label="Specification"
                [mono]="true"
                [rows]="10"
                [(value)]="spec"
                placeholder="openapi: 3.0.3&#10;info:&#10;  title: Bike API"
                hint="YAML or JSON."
                data-testid="openapi-spec"
              />
            }
            @case ('file') {
              <label
                class="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed border-line-strong px-4 py-8 text-center transition-colors hover:border-accent/60 hover:bg-accent/5"
              >
                <mf-icon name="file-up" class="size-6 text-fg-subtle" />
                <span class="text-[13px] font-medium text-fg">{{
                  fileName() || 'Choose a .yaml, .yml or .json file'
                }}</span>
                <span class="text-xs text-fg-subtle">{{
                  fileName() ? fileSize() : 'Up to 5 MB'
                }}</span>
                <input
                  type="file"
                  class="sr-only"
                  accept=".yaml,.yml,.json,application/json,application/yaml"
                  (change)="onFile($event)"
                />
              </label>
            }
          }
          <div class="grid gap-4 sm:grid-cols-3">
            <mf-input
              label="Integration key"
              [optional]="true"
              [mono]="true"
              [(value)]="integrationKey"
              placeholder="bike_api"
            />
            <mf-input
              label="Base URL override"
              [optional]="true"
              type="url"
              [mono]="true"
              [(value)]="baseUrl"
              placeholder="From the spec"
            />
            <mf-input label="Max tools" type="number" [min]="1" [max]="200" [(value)]="maxTools" />
          </div>
          <p class="text-xs leading-relaxed text-fg-subtle">
            GET operations become read tools, POST/PUT/PATCH become write tools and DELETE becomes
            destructive — those need admin approval before they’re exposed.
          </p>
        </div>
      }
      <ng-container dialogFooter>
        @if (preview()) {
          <button
            mfButton
            variant="ghost"
            icon="arrow-left"
            type="button"
            class="mr-auto"
            (click)="back()"
          >
            Back
          </button>
          <button mfButton variant="ghost" type="button" (click)="cancel()">Cancel</button>
          <button
            mfButton
            variant="primary"
            icon="download"
            type="button"
            [loading]="busy()"
            [disabled]="!selectionCount()"
            (click)="apply()"
            data-testid="apply-import"
          >
            Import {{ selectionCount() }} {{ selectionCount() === 1 ? 'item' : 'items' }}
          </button>
        } @else {
          <button mfButton variant="ghost" type="button" (click)="cancel()">Cancel</button>
          <button
            mfButton
            variant="primary"
            icon="scan-search"
            type="button"
            [loading]="busy()"
            [disabled]="!canPreview()"
            (click)="load()"
            data-testid="preview-import"
          >
            Preview import
          </button>
        }
      </ng-container>
    </mf-dialog>
  `,
})
export class OpenApiImportComponent {
  protected readonly data = inject<OpenApiImportData>(DIALOG_DATA);
  private readonly ref = inject<DialogRef<ApplyImportResponse>>(DialogRef);
  private readonly api = inject(IntegrationsApi);
  private readonly toast = inject(ToastService);

  protected readonly sources = SOURCES;
  protected readonly source = signal<Source>('url');
  protected readonly url = signal('');
  protected readonly spec = signal('');
  protected readonly fileText = signal('');
  protected readonly fileName = signal('');
  protected readonly fileSize = signal('');
  protected readonly integrationKey = signal('');
  protected readonly baseUrl = signal('');
  protected readonly maxTools = signal('50');
  protected readonly busy = signal(false);
  protected readonly error = signal<{ title: string; detail?: string } | null>(null);
  protected readonly preview = signal<ImportPreview | null>(null);
  private readonly review = viewChild<ImportReviewComponent>('review');

  protected readonly canClose = guardDialogClose(() => !!this.preview() || !!this.spec().trim());
  protected readonly canPreview = computed(() => {
    switch (this.source()) {
      case 'url':
        return /^https?:\/\/\S+$/.test(this.url().trim());
      case 'paste':
        return !!this.spec().trim();
      case 'file':
        return !!this.fileText();
    }
  });
  protected readonly env = computed(() => {
    const integ = this.preview()?.integration;
    return integ ? integrationEnv(integ) : [];
  });
  protected readonly keyTaken = computed(() => {
    const id = this.preview()?.integration?.id;
    return !!id && this.data.takenKeys.includes(id);
  });
  protected readonly selectionCount = computed(() => {
    const s = this.review()?.selection();
    return s ? s.tools.length + s.resources.length : 0;
  });

  protected onFile(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    this.error.set(null);
    if (file.size > MAX_SPEC_BYTES) {
      this.error.set({
        title: 'File too large',
        detail: 'OpenAPI documents up to 5 MB can be imported.',
      });
      return;
    }
    this.fileName.set(file.name);
    this.fileSize.set(formatBytes(file.size));
    void file.text().then((text) => this.fileText.set(text));
  }

  protected load(): void {
    const source = this.source();
    const max = Number(this.maxTools());
    this.busy.set(true);
    this.error.set(null);
    this.api
      .importOpenApi(this.data.projectId, {
        url: source === 'url' ? this.url().trim() : undefined,
        spec: source === 'paste' ? this.spec() : source === 'file' ? this.fileText() : undefined,
        integrationKey: this.integrationKey().trim() || undefined,
        baseUrl: this.baseUrl().trim() || undefined,
        maxTools: Number.isFinite(max) && max > 0 ? max : undefined,
      })
      .subscribe({
        next: (preview) => {
          this.busy.set(false);
          this.preview.set(preview);
        },
        error: (err: unknown) => {
          this.busy.set(false);
          this.error.set(ApiError.from(err));
        },
      });
  }

  protected back(): void {
    this.preview.set(null);
    this.error.set(null);
  }

  protected apply(): void {
    const preview = this.preview();
    const selection = this.review()?.selection();
    if (!preview || !selection) return;
    this.busy.set(true);
    this.error.set(null);
    this.api
      .applyImport(this.data.projectId, {
        integration: preview.integration,
        tools: selection.tools,
        resources: selection.resources,
      })
      .subscribe({
        next: (result) => {
          this.busy.set(false);
          const tools = result.tools.length;
          this.toast.success(
            `Imported ${tools} ${tools === 1 ? 'tool' : 'tools'}`,
            result.integration
              ? `${result.integration.name} was added. Store its credentials before testing.`
              : undefined,
          );
          this.ref.close(result);
        },
        error: (err: unknown) => {
          this.busy.set(false);
          this.error.set(ApiError.from(err));
        },
      });
  }

  protected async cancel(): Promise<void> {
    if (await this.canClose()) this.ref.close();
  }
}
