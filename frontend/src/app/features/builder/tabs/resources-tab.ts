import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { ResourcesApi } from '../../../core/api/resources.api';
import { ProjectContextService } from '../../../core/context/project-context.service';
import type { Resource } from '../../../core/models/api';
import { ToastService } from '../../../core/notify/toast.service';
import { formatRelative } from '../../../core/util/format';
import { projectCapabilities, ROLE_HINT } from '../../../core/util/roles';
import { BadgeComponent } from '../../../shared/ui/badge';
import { ButtonComponent } from '../../../shared/ui/button';
import { CardComponent } from '../../../shared/ui/card';
import { CellDefDirective, DataTableComponent, type Column } from '../../../shared/ui/data-table';
import { ConfirmService } from '../../../shared/ui/dialog/confirm';
import { DialogService } from '../../../shared/ui/dialog/dialog.service';
import { SwitchComponent } from '../../../shared/ui/form/checkbox';
import { MenuButtonComponent, type MenuAction } from '../../../shared/ui/menu';
import { EmptyStateComponent, ErrorStateComponent } from '../../../shared/ui/states';
import { ResourceEditorComponent, type ResourceEditorData } from '../resources/resource-editor';

@Component({
  selector: 'mf-builder-resources-tab',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    CellDefDirective,
    DataTableComponent,
    SwitchComponent,
    MenuButtonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
  ],
  template: `
    <div class="mb-4 flex flex-wrap items-start justify-between gap-3">
      <p class="max-w-2xl text-[13px] leading-relaxed text-fg-muted">
        Resources are read-only documents or records a client can attach as context — a handbook
        page, a customer profile, today’s orders. URIs with
        <code class="font-mono text-fg">{{ '{' }}param{{ '}' }}</code> segments become templates.
      </p>
      <button
        mfButton
        variant="primary"
        icon="plus"
        type="button"
        [disabled]="!caps().canEdit"
        (click)="edit(null)"
        data-testid="new-resource"
      >
        New resource
      </button>
    </div>
    <mf-card [padded]="false">
      @if (resources.error() && !rows().length) {
        <mf-error-state
          [error]="resources.error()"
          title="Resources couldn’t be loaded"
          (retry)="resources.reload()"
        />
      } @else if (resources.hasValue() && !rows().length) {
        <mf-empty-state
          icon="file-text"
          title="No resources yet"
          description="Expose reference data clients can read without calling a tool."
        >
          <button
            mfButton
            variant="primary"
            icon="plus"
            type="button"
            [disabled]="!caps().canEdit"
            (click)="edit(null)"
          >
            Add a resource
          </button>
        </mf-empty-state>
      } @else {
        <mf-data-table
          [columns]="columns"
          [rows]="rows()"
          [loading]="resources.isLoading() && !rows().length"
          [trackBy]="trackById"
          [rowClickable]="true"
          (rowClick)="edit($event)"
          caption="Resources"
        >
          <ng-template mfCell="name" [mfCellOf]="rows()" let-r>
            <p class="font-mono text-[13px] font-medium text-fg">{{ r.name }}</p>
            <p class="mt-0.5 truncate font-mono text-2xs text-fg-subtle">{{ r.uri }}</p>
          </ng-template>
          <ng-template mfCell="kind" [mfCellOf]="rows()" let-r>
            @if (r.uri.includes('{')) {
              <mf-badge tone="accent">Template</mf-badge>
            } @else {
              <mf-badge>Static URI</mf-badge>
            }
          </ng-template>
          <ng-template mfCell="handler" [mfCellOf]="rows()" let-r>
            <span class="text-xs text-fg-muted">{{ r.spec.handler.type }}</span>
          </ng-template>
          <ng-template mfCell="enabled" [mfCellOf]="rows()" let-r>
            <div data-no-row-click>
              <mf-switch
                [hasLabel]="false"
                [ariaLabel]="(r.enabled ? 'Disable ' : 'Enable ') + r.name"
                [checked]="r.enabled"
                [disabled]="!caps().canEdit"
                (checkedChange)="setEnabled(r, $event)"
              />
            </div>
          </ng-template>
          <ng-template mfCell="updatedAt" [mfCellOf]="rows()" let-r>
            <span class="text-xs text-fg-muted">{{ relative(r.updatedAt) }}</span>
          </ng-template>
          <ng-template mfCell="actions" [mfCellOf]="rows()" let-r>
            <mf-menu-button [items]="actionsFor(r)" [label]="'Actions for ' + r.name" />
          </ng-template>
        </mf-data-table>
      }
    </mf-card>
  `,
})
export class BuilderResourcesTab {
  private readonly api = inject(ResourcesApi);
  private readonly context = inject(ProjectContextService);
  private readonly dialogs = inject(DialogService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly projectId = input.required<string>();

  protected readonly caps = computed(() => projectCapabilities(this.context.current()?.myRole));
  protected readonly resources = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.api.list(params),
  });
  protected readonly rows = linkedSignal<Resource[]>(() =>
    this.resources.hasValue() ? this.resources.value() : [],
  );
  protected readonly trackById = (r: Resource) => r.id;
  protected readonly relative = (iso: string) => formatRelative(iso);
  protected readonly columns: Column<Resource>[] = [
    { key: 'name', label: 'Resource', mobile: 'title' },
    { key: 'kind', label: 'Kind', width: '130px' },
    { key: 'mimeType', label: 'MIME type', mono: true, showFrom: 'lg', width: '160px' },
    { key: 'handler', label: 'Handler', showFrom: 'lg', width: '110px' },
    { key: 'enabled', label: 'Enabled', width: '90px' },
    { key: 'updatedAt', label: 'Updated', showFrom: 'xl', width: '120px' },
    { key: 'actions', label: 'Actions', mobile: 'actions', align: 'right', width: '56px' },
  ];

  protected actionsFor(r: Resource): MenuAction[] {
    const canEdit = this.caps().canEdit;
    return [
      { label: 'Edit', icon: 'square-pen', run: () => void this.edit(r) },
      {
        label: r.enabled ? 'Disable' : 'Enable',
        icon: r.enabled ? 'circle-pause' : 'circle-play',
        disabled: !canEdit,
        hint: ROLE_HINT.edit,
        run: () => this.setEnabled(r, !r.enabled),
      },
      {
        label: 'Delete',
        icon: 'trash',
        danger: true,
        separatorBefore: true,
        disabled: !canEdit,
        hint: ROLE_HINT.edit,
        run: () => void this.remove(r),
      },
    ];
  }

  protected async edit(resource: Resource | null): Promise<void> {
    const project = this.context.current();
    const ref = this.dialogs.drawer<Resource, ResourceEditorData, ResourceEditorComponent>(
      ResourceEditorComponent,
      {
        width: '720px',
        data: {
          projectId: this.projectId(),
          language: project?.language ?? 'python',
          resource,
          canEdit: this.caps().canEdit,
        },
      },
    );
    const saved = await firstValueFrom(ref.closed);
    if (!saved) return;
    this.resources.reload();
    this.context.reload();
  }

  protected setEnabled(r: Resource, enabled: boolean): void {
    this.api
      .setEnabled(this.projectId(), r.id, enabled)
      .subscribe((updated) =>
        this.rows.update((rows) => rows.map((x) => (x.id === updated.id ? updated : x))),
      );
  }

  private async remove(r: Resource): Promise<void> {
    const ok = await this.confirm.confirm({
      title: `Delete ${r.name}?`,
      message: 'Clients will no longer be able to read it after the next generated version.',
      confirmLabel: 'Delete resource',
      tone: 'danger',
    });
    if (!ok) return;
    this.api.delete(this.projectId(), r.id).subscribe(() => {
      this.rows.update((rows) => rows.filter((x) => x.id !== r.id));
      this.toast.success(`${r.name} deleted`);
      this.context.reload();
    });
  }
}
