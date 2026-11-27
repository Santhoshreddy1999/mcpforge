import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ApiError } from '../../../core/api/api-error';
import { ProjectsApi } from '../../../core/api/projects.api';
import { TemplatesApi } from '../../../core/api/templates.api';
import { OrgContextService } from '../../../core/context/org-context.service';
import type { ProjectDetail, TemplateSummary } from '../../../core/models/api';
import { toText } from '../../../core/util/manifest-text';
import { humanize } from '../../../core/util/status';
import { CodeEditorComponent } from '../../../shared/editor/code-editor';
import { MarkdownComponent } from '../../../shared/markdown/markdown';
import { BadgeComponent } from '../../../shared/ui/badge';
import { ButtonComponent } from '../../../shared/ui/button';
import { CardComponent } from '../../../shared/ui/card';
import { DrawerLayoutComponent } from '../../../shared/ui/dialog/dialog-layout';
import { DialogService } from '../../../shared/ui/dialog/dialog.service';
import { InputComponent } from '../../../shared/ui/form/input';
import { IconComponent } from '../../../shared/ui/icon/icon';
import { ManifestSummaryComponent } from '../../../shared/ui/manifest-summary';
import { SkeletonComponent, SkeletonTextComponent } from '../../../shared/ui/misc';
import { EmptyStateComponent, ErrorStateComponent } from '../../../shared/ui/states';
import { TabsComponent, type TabItem } from '../../../shared/ui/tabs';
import { ProjectCreatedHandler } from './project-created';

const DIFFICULTY_TONE = { starter: 'success', intermediate: 'info', advanced: 'warning' } as const;

interface PreviewData {
  template: TemplateSummary;
}

@Component({
  selector: 'mf-template-preview',
  imports: [
    DrawerLayoutComponent,
    TabsComponent,
    MarkdownComponent,
    ManifestSummaryComponent,
    CodeEditorComponent,
    InputComponent,
    ButtonComponent,
    BadgeComponent,
    SkeletonTextComponent,
    ErrorStateComponent,
  ],
  template: `
    <mf-drawer
      [title]="data.template.name"
      [description]="data.template.description"
      [padded]="false"
    >
      <div drawerEyebrow class="mb-1 flex flex-wrap items-center gap-1.5">
        <mf-badge tone="accent">{{ data.template.category }}</mf-badge>
        <mf-badge [tone]="difficultyTone(data.template.difficulty)">{{
          humanize(data.template.difficulty)
        }}</mf-badge>
        <mf-badge [mono]="true">{{ data.template.language }}</mf-badge>
      </div>

      <mf-tabs class="px-5 pt-2" [tabs]="tabs" [(active)]="tab" label="Template preview" />
      <div class="p-5">
        @if (detail.isLoading()) {
          <mf-skeleton-text [lines]="8" />
        } @else if (detail.error()) {
          <mf-error-state [error]="detail.error()" [compact]="true" (retry)="detail.reload()" />
        } @else if (detail.hasValue()) {
          @switch (tab()) {
            @case ('overview') {
              @if (detail.value().readme) {
                <mf-markdown [source]="detail.value().readme" />
              }
              <div class="mt-6"><mf-manifest-summary [manifest]="detail.value().manifest" /></div>
            }
            @case ('manifest') {
              <p class="mb-3 text-xs text-fg-muted">
                The exact manifest your project will start from. You can edit everything after
                creating it.
              </p>
              <mf-code-editor
                [value]="manifestYaml()"
                language="yaml"
                [readOnly]="true"
                height="60vh"
                ariaLabel="Template manifest"
              />
            }
          }
        }
      </div>

      <form
        drawerFooter
        id="use-template"
        class="flex w-full flex-col gap-2 sm:flex-row sm:items-start"
        (submit)="create($event)"
      >
        <mf-input
          class="flex-1"
          ariaLabel="Project name"
          placeholder="Project name"
          [(value)]="name"
          [error]="error()"
        />
        <button
          mfButton
          variant="primary"
          type="submit"
          icon="plus"
          [loading]="pending()"
          data-testid="use-template"
        >
          Use this template
        </button>
      </form>
    </mf-drawer>
  `,
})
export class TemplatePreviewComponent {
  protected readonly data = inject<PreviewData>(DIALOG_DATA);
  private readonly ref = inject<DialogRef<ProjectDetail>>(DialogRef);
  private readonly templates = inject(TemplatesApi);
  private readonly projects = inject(ProjectsApi);
  private readonly org = inject(OrgContextService);

  protected readonly tabs: TabItem<'overview' | 'manifest'>[] = [
    { id: 'overview', label: 'Overview', icon: 'book-open' },
    { id: 'manifest', label: 'Manifest', icon: 'file-code' },
  ];
  protected readonly tab = signal<'overview' | 'manifest'>('overview');
  protected readonly name = signal(this.data.template.name);
  protected readonly pending = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly detail = rxResource({
    params: () => this.data.template.id,
    stream: ({ params }) => this.templates.get(params),
  });

  protected readonly manifestYaml = computed(() =>
    this.detail.hasValue() ? toText(this.detail.value().manifest, 'yaml') : '',
  );
  protected humanize = humanize;

  protected difficultyTone(difficulty: TemplateSummary['difficulty']) {
    return DIFFICULTY_TONE[difficulty] ?? 'neutral';
  }

  protected create(event: Event): void {
    event.preventDefault();
    const name = this.name().trim();
    if (!name) {
      this.error.set('Give the project a name.');
      return;
    }
    this.pending.set(true);
    this.error.set(null);
    this.projects
      .create({
        name,
        templateId: this.data.template.id,
        language: this.data.template.language,
        organizationId: this.org.currentId() ?? undefined,
      })
      .subscribe({
        next: (project) => this.ref.close(project),
        error: (err: unknown) => {
          this.pending.set(false);
          const e = ApiError.from(err);
          this.error.set(e.fieldError('name') ?? e.detail ?? e.title);
        },
      });
  }
}

@Component({
  selector: 'mf-template-gallery',
  imports: [
    CardComponent,
    InputComponent,
    BadgeComponent,
    ButtonComponent,
    IconComponent,
    SkeletonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
  ],
  template: `
    <div class="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
      <mf-input
        class="sm:w-72"
        icon="search"
        type="search"
        placeholder="Search templates"
        ariaLabel="Search templates"
        [clearable]="true"
        [(value)]="query"
      />
      <div class="flex flex-wrap gap-1.5" role="group" aria-label="Category">
        @for (c of categories(); track c) {
          <button
            type="button"
            class="h-7 rounded-full border px-3 text-xs font-medium transition-colors duration-150"
            [class]="
              category() === c
                ? 'border-accent/50 bg-accent/12 text-accent-text'
                : 'border-line text-fg-muted hover:border-line-strong hover:text-fg'
            "
            [attr.aria-pressed]="category() === c"
            (click)="category.set(c)"
          >
            {{ c }}
          </button>
        }
      </div>
    </div>

    <div class="mt-5">
      @if (templates.isLoading()) {
        <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          @for (i of [1, 2, 3, 4, 5, 6]; track i) {
            <mf-skeleton class="h-48" />
          }
        </div>
      } @else if (templates.error()) {
        <mf-card
          ><mf-error-state
            [error]="templates.error()"
            title="Templates couldn’t be loaded"
            (retry)="templates.reload()"
        /></mf-card>
      } @else if (filtered().length === 0) {
        <mf-card>
          <mf-empty-state
            icon="layers"
            title="No templates match"
            description="Try another search or category, or start from the guided wizard instead."
          >
            <button mfButton type="button" (click)="query.set(''); category.set('All')">
              Show all templates
            </button>
          </mf-empty-state>
        </mf-card>
      } @else {
        <ul class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="template-grid">
          @for (t of filtered(); track t.id) {
            <li>
              <button
                type="button"
                class="mf-card group flex h-full w-full flex-col p-4 text-left transition-[border-color,box-shadow] duration-150 hover:border-accent/40 hover:shadow-pop"
                (click)="preview(t)"
              >
                <div class="flex items-center gap-2">
                  <mf-badge tone="accent">{{ t.category }}</mf-badge>
                  <mf-badge [tone]="difficultyTone(t.difficulty)">{{ t.difficulty }}</mf-badge>
                  <span class="ml-auto font-mono text-2xs text-fg-subtle">{{ t.language }}</span>
                </div>
                <p class="mt-3 text-sm font-semibold text-fg">{{ t.name }}</p>
                <p class="mt-1 line-clamp-3 text-[13px] leading-5 text-fg-muted">
                  {{ t.description }}
                </p>
                <div class="flex-1"></div>
                <div
                  class="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-3 text-xs text-fg-muted"
                >
                  <span class="inline-flex items-center gap-1"
                    ><mf-icon name="wrench" class="size-3.5 text-fg-subtle" />{{
                      t.toolCount
                    }}
                    tools</span
                  >
                  @if (t.resourceCount) {
                    <span class="inline-flex items-center gap-1"
                      ><mf-icon name="file-text" class="size-3.5 text-fg-subtle" />{{
                        t.resourceCount
                      }}</span
                    >
                  }
                  @if (t.integrations.length) {
                    <span class="inline-flex items-center gap-1 truncate"
                      ><mf-icon name="plug" class="size-3.5 text-fg-subtle" />{{
                        t.integrations.join(', ')
                      }}</span
                    >
                  }
                  <span
                    class="ml-auto inline-flex items-center gap-1 text-accent-text opacity-0 transition-opacity group-hover:opacity-100"
                  >
                    Preview <mf-icon name="arrow-right" class="size-3.5" />
                  </span>
                </div>
              </button>
            </li>
          }
        </ul>
      }
    </div>
  `,
})
export class TemplateGalleryComponent {
  private readonly api = inject(TemplatesApi);
  private readonly dialogs = inject(DialogService);
  private readonly created = inject(ProjectCreatedHandler);

  protected readonly query = signal('');
  protected readonly category = signal('All');

  protected readonly templates = rxResource({ stream: () => this.api.list() });

  private readonly list = computed(() => (this.templates.hasValue() ? this.templates.value() : []));

  protected readonly categories = computed(() => [
    'All',
    ...new Set(this.list().map((t) => t.category)),
  ]);

  protected readonly filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    const category = this.category();
    return this.list().filter(
      (t) =>
        (category === 'All' || t.category === category) &&
        (!q ||
          `${t.name} ${t.description} ${t.tags.join(' ')} ${t.integrations.join(' ')}`
            .toLowerCase()
            .includes(q)),
    );
  });

  protected difficultyTone(difficulty: TemplateSummary['difficulty']) {
    return DIFFICULTY_TONE[difficulty] ?? 'neutral';
  }

  protected preview(template: TemplateSummary): void {
    const ref = this.dialogs.drawer<ProjectDetail, PreviewData, TemplatePreviewComponent>(
      TemplatePreviewComponent,
      {
        data: { template },
        width: '760px',
        ariaLabel: `Template ${template.name}`,
      },
    );
    ref.closed.subscribe((project) => {
      if (project)
        this.created.done(
          project,
          `Started from the ${template.name} template. Write tools are pending approval.`,
        );
    });
  }
}
