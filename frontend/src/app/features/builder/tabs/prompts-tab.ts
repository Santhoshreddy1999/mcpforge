import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { PromptsApi } from '../../../core/api/resources.api';
import { ProjectContextService } from '../../../core/context/project-context.service';
import type { Prompt } from '../../../core/models/api';
import { ToastService } from '../../../core/notify/toast.service';
import { formatRelative } from '../../../core/util/format';
import { projectCapabilities, ROLE_HINT } from '../../../core/util/roles';
import { ButtonComponent } from '../../../shared/ui/button';
import { CardComponent } from '../../../shared/ui/card';
import { CellDefDirective, DataTableComponent, type Column } from '../../../shared/ui/data-table';
import { ConfirmService } from '../../../shared/ui/dialog/confirm';
import { DialogService } from '../../../shared/ui/dialog/dialog.service';
import { SwitchComponent } from '../../../shared/ui/form/checkbox';
import { MenuButtonComponent, type MenuAction } from '../../../shared/ui/menu';
import { EmptyStateComponent, ErrorStateComponent } from '../../../shared/ui/states';
import { PromptEditorComponent, type PromptEditorData } from '../prompts/prompt-editor';

@Component({
  selector: 'mf-builder-prompts-tab',
  imports: [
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
        Prompts are message templates users pick in their client (often as slash commands), such as
        “Draft a monthly report for bike 3”. Arguments fill the placeholders.
      </p>
      <button
        mfButton
        variant="primary"
        icon="plus"
        type="button"
        [disabled]="!caps().canEdit"
        (click)="edit(null)"
        data-testid="new-prompt"
      >
        New prompt
      </button>
    </div>
    <mf-card [padded]="false">
      @if (prompts.error() && !rows().length) {
        <mf-error-state
          [error]="prompts.error()"
          title="Prompts couldn’t be loaded"
          (retry)="prompts.reload()"
        />
      } @else if (prompts.hasValue() && !rows().length) {
        <mf-empty-state
          icon="message-square"
          title="No prompts yet"
          description="Package your best instructions so every user gets consistent results."
        >
          <button
            mfButton
            variant="primary"
            icon="plus"
            type="button"
            [disabled]="!caps().canEdit"
            (click)="edit(null)"
          >
            Add a prompt
          </button>
        </mf-empty-state>
      } @else {
        <mf-data-table
          [columns]="columns"
          [rows]="rows()"
          [loading]="prompts.isLoading() && !rows().length"
          [trackBy]="trackById"
          [rowClickable]="true"
          (rowClick)="edit($event)"
          caption="Prompts"
        >
          <ng-template mfCell="name" [mfCellOf]="rows()" let-p>
            <p class="font-mono text-[13px] font-medium text-fg">{{ p.name }}</p>
            <p class="mt-0.5 line-clamp-1 text-xs text-fg-muted">
              {{ p.title || p.description || '—' }}
            </p>
          </ng-template>
          <ng-template mfCell="arguments" [mfCellOf]="rows()" let-p>
            <span class="font-mono text-xs text-fg-muted">{{ argumentList(p) }}</span>
          </ng-template>
          <ng-template mfCell="enabled" [mfCellOf]="rows()" let-p>
            <div data-no-row-click>
              <mf-switch
                [hasLabel]="false"
                [ariaLabel]="(p.enabled ? 'Disable ' : 'Enable ') + p.name"
                [checked]="p.enabled"
                [disabled]="!caps().canEdit"
                (checkedChange)="setEnabled(p, $event)"
              />
            </div>
          </ng-template>
          <ng-template mfCell="updatedAt" [mfCellOf]="rows()" let-p>
            <span class="text-xs text-fg-muted">{{ relative(p.updatedAt) }}</span>
          </ng-template>
          <ng-template mfCell="actions" [mfCellOf]="rows()" let-p>
            <mf-menu-button [items]="actionsFor(p)" [label]="'Actions for ' + p.name" />
          </ng-template>
        </mf-data-table>
      }
    </mf-card>
  `,
})
export class BuilderPromptsTab {
  private readonly api = inject(PromptsApi);
  private readonly context = inject(ProjectContextService);
  private readonly dialogs = inject(DialogService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly projectId = input.required<string>();

  protected readonly caps = computed(() => projectCapabilities(this.context.current()?.myRole));
  protected readonly prompts = rxResource({
    params: () => this.projectId(),
    stream: ({ params }) => this.api.list(params),
  });
  protected readonly rows = linkedSignal<Prompt[]>(() =>
    this.prompts.hasValue() ? this.prompts.value() : [],
  );
  protected readonly trackById = (p: Prompt) => p.id;
  protected readonly relative = (iso: string) => formatRelative(iso);
  protected readonly columns: Column<Prompt>[] = [
    { key: 'name', label: 'Prompt', mobile: 'title' },
    { key: 'arguments', label: 'Arguments', width: '240px' },
    { key: 'enabled', label: 'Enabled', width: '90px' },
    { key: 'updatedAt', label: 'Updated', showFrom: 'lg', width: '120px' },
    { key: 'actions', label: 'Actions', mobile: 'actions', align: 'right', width: '56px' },
  ];

  protected argumentList(p: Prompt): string {
    const args = p.spec.arguments ?? [];
    return args.length ? args.map((a) => (a.required ? a.name : `${a.name}?`)).join(', ') : '—';
  }

  protected actionsFor(p: Prompt): MenuAction[] {
    const canEdit = this.caps().canEdit;
    return [
      { label: 'Edit', icon: 'square-pen', run: () => void this.edit(p) },
      {
        label: p.enabled ? 'Disable' : 'Enable',
        icon: p.enabled ? 'circle-pause' : 'circle-play',
        disabled: !canEdit,
        hint: ROLE_HINT.edit,
        run: () => this.setEnabled(p, !p.enabled),
      },
      {
        label: 'Delete',
        icon: 'trash',
        danger: true,
        separatorBefore: true,
        disabled: !canEdit,
        hint: ROLE_HINT.edit,
        run: () => void this.remove(p),
      },
    ];
  }

  protected async edit(prompt: Prompt | null): Promise<void> {
    const ref = this.dialogs.drawer<Prompt, PromptEditorData, PromptEditorComponent>(
      PromptEditorComponent,
      {
        width: '680px',
        data: { projectId: this.projectId(), prompt, canEdit: this.caps().canEdit },
      },
    );
    const saved = await firstValueFrom(ref.closed);
    if (!saved) return;
    this.prompts.reload();
    this.context.reload();
  }

  protected setEnabled(p: Prompt, enabled: boolean): void {
    this.api
      .setEnabled(this.projectId(), p.id, enabled)
      .subscribe((updated) =>
        this.rows.update((rows) => rows.map((x) => (x.id === updated.id ? updated : x))),
      );
  }

  private async remove(p: Prompt): Promise<void> {
    const ok = await this.confirm.confirm({
      title: `Delete ${p.name}?`,
      message: 'Users will no longer see it in their client after the next generated version.',
      confirmLabel: 'Delete prompt',
      tone: 'danger',
    });
    if (!ok) return;
    this.api.delete(this.projectId(), p.id).subscribe(() => {
      this.rows.update((rows) => rows.filter((x) => x.id !== p.id));
      this.toast.success(`${p.name} deleted`);
      this.context.reload();
    });
  }
}
