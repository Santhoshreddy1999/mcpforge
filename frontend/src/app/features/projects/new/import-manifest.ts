import { Component, computed, inject, signal } from '@angular/core';
import { ApiError } from '../../../core/api/api-error';
import { ProjectsApi } from '../../../core/api/projects.api';
import { OrgContextService } from '../../../core/context/org-context.service';
import { convertText, type ManifestFormat } from '../../../core/util/manifest-text';
import { formatBytes } from '../../../core/util/format';
import { CodeEditorComponent } from '../../../shared/editor/code-editor';
import { checkManifestText, manifestMarkers } from '../../../shared/schema/manifest-validation';
import { ButtonComponent } from '../../../shared/ui/button';
import { CalloutComponent, CardComponent } from '../../../shared/ui/card';
import { InputComponent } from '../../../shared/ui/form/input';
import { IconComponent } from '../../../shared/ui/icon/icon';
import { LintReportComponent } from '../../../shared/ui/lint-report';
import { ManifestSummaryComponent } from '../../../shared/ui/manifest-summary';
import { SegmentedComponent, type SegmentOption } from '../../../shared/ui/tabs';
import { ProjectCreatedHandler } from './project-created';

const MAX_MANIFEST_BYTES = 1024 * 1024;

@Component({
  selector: 'mf-import-manifest',
  imports: [
    CardComponent,
    CalloutComponent,
    InputComponent,
    ButtonComponent,
    IconComponent,
    SegmentedComponent,
    CodeEditorComponent,
    ManifestSummaryComponent,
    LintReportComponent,
  ],
  template: `
    <div class="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
      <mf-card
        title="Manifest"
        icon="file-code"
        description="Drop an mcpforge.yaml / .json file or paste its contents."
      >
        <div cardActions>
          <mf-segmented
            label="Format"
            [options]="formats"
            [value]="format()"
            (valueChange)="switchFormat($event)"
          />
        </div>
        <label
          class="mb-4 flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed px-4 py-6 text-center transition-colors duration-150"
          [class]="
            dragging()
              ? 'border-accent bg-accent/8'
              : 'border-line-strong hover:border-accent/50 hover:bg-elevated/40'
          "
          (dragover)="onDragOver($event)"
          (dragleave)="dragging.set(false)"
          (drop)="onDrop($event)"
        >
          <mf-icon name="upload" class="size-5 text-fg-subtle" />
          <span class="text-[13px] text-fg">
            <span class="font-medium text-accent-text">Choose a file</span> or drag it here
          </span>
          <span class="text-2xs text-fg-subtle"
            >YAML or JSON, up to 1 MiB{{ fileName() ? ' · loaded ' + fileName() : '' }}</span
          >
          <input
            type="file"
            class="sr-only"
            accept=".yaml,.yml,.json,application/json,application/yaml,text/yaml"
            (change)="onFile($event)"
            data-testid="import-file"
          />
        </label>
        <mf-code-editor
          [(value)]="text"
          [language]="format()"
          height="440px"
          [markers]="markers()"
          ariaLabel="Manifest to import"
          [path]="'import.' + format()"
        />
        @if (fileError()) {
          <p class="mf-field-error">{{ fileError() }}</p>
        }
      </mf-card>

      <div class="space-y-4">
        <mf-card title="Preview" icon="scan-search">
          @if (!text().trim()) {
            <p class="text-[13px] text-fg-muted">
              The import preview shows what will be created once the document parses.
            </p>
          } @else if (check().parseError; as e) {
            <mf-callout tone="danger" title="The document doesn’t parse"
              >Line {{ e.line }}, column {{ e.column }}: {{ e.message }}</mf-callout
            >
          } @else if (check().manifest; as m) {
            @if (check().problems.length) {
              <mf-callout
                tone="warning"
                class="mb-4"
                [title]="check().problems.length + ' schema problem(s)'"
              >
                <ul class="space-y-0.5">
                  @for (p of check().problems.slice(0, 5); track $index) {
                    <li>
                      <code class="font-mono text-2xs">{{ p.path }}</code> — {{ p.message }}
                    </li>
                  }
                </ul>
              </mf-callout>
            }
            <mf-manifest-summary [manifest]="m" />
          }
        </mf-card>

        <mf-card title="Import" icon="folder-plus">
          <mf-input
            label="Project name"
            [optional]="true"
            hint="Defaults to the manifest’s display name."
            [(value)]="name"
            [placeholder]="check().manifest?.metadata.displayName ?? ''"
          />
          <mf-callout tone="neutral" class="mt-4"
            >Write tools always start as pending approval after an import, whatever the file
            says.</mf-callout
          >
          @if (error(); as e) {
            <mf-callout tone="danger" class="mt-4" [title]="e.title">{{
              e.detail ?? 'The manifest was rejected.'
            }}</mf-callout>
            @if (e.lint) {
              <mf-lint-report class="mt-3" [report]="e.lint" />
            }
          }
          <button
            mfButton
            variant="primary"
            class="mt-4"
            type="button"
            icon="upload"
            [block]="true"
            [disabled]="!check().manifest"
            [loading]="pending()"
            (click)="submit()"
            data-testid="import-submit"
          >
            Import manifest
          </button>
        </mf-card>
      </div>
    </div>
  `,
})
export class ImportManifestComponent {
  private readonly api = inject(ProjectsApi);
  private readonly org = inject(OrgContextService);
  private readonly created = inject(ProjectCreatedHandler);

  protected readonly formats: SegmentOption<ManifestFormat>[] = [
    { value: 'yaml', label: 'YAML' },
    { value: 'json', label: 'JSON' },
  ];

  protected readonly text = signal('');
  protected readonly format = signal<ManifestFormat>('yaml');
  protected readonly name = signal('');
  protected readonly fileName = signal<string | null>(null);
  protected readonly fileError = signal<string | null>(null);
  protected readonly dragging = signal(false);
  protected readonly pending = signal(false);
  protected readonly error = signal<ApiError | null>(null);

  protected readonly check = computed(() => checkManifestText(this.text(), this.format()));
  protected readonly markers = computed(() =>
    this.text().trim() ? manifestMarkers(this.text(), this.check()) : [],
  );

  protected switchFormat(format: ManifestFormat): void {
    if (format === this.format()) return;
    const converted = this.text().trim() ? convertText(this.text(), this.format(), format) : '';
    if (converted !== null) this.text.set(converted);
    this.format.set(format);
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(true);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) void this.load(file);
  }

  protected onFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) void this.load(file);
    input.value = '';
  }

  private async load(file: File): Promise<void> {
    this.fileError.set(null);
    if (file.size > MAX_MANIFEST_BYTES) {
      this.fileError.set(
        `${file.name} is ${formatBytes(file.size)}; manifests are limited to 1 MiB.`,
      );
      return;
    }
    const content = await file.text();
    const json = /\.json$/i.test(file.name) || content.trimStart().startsWith('{');
    this.format.set(json ? 'json' : 'yaml');
    this.text.set(content);
    this.fileName.set(file.name);
  }

  protected submit(): void {
    if (!this.check().manifest || this.pending()) return;
    this.pending.set(true);
    this.error.set(null);
    this.api
      .import({
        manifest: this.text(),
        organizationId: this.org.currentId() ?? undefined,
        name: this.name().trim() || undefined,
      })
      .subscribe({
        next: (project) =>
          this.created.done(project, 'Imported. Write tools are pending approval.'),
        error: (err: unknown) => {
          this.pending.set(false);
          this.error.set(ApiError.from(err));
        },
      });
  }
}
