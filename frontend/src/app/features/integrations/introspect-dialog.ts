import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { ApiError } from '../../core/api/api-error';
import { IntegrationsApi } from '../../core/api/integrations.api';
import type {
  ApplyImportResponse,
  DbTable,
  Integration,
  IntrospectionResult,
} from '../../core/models/api';
import { ToastService } from '../../core/notify/toast.service';
import { DEFAULT_ENVIRONMENT } from '../../core/util/environments';
import { formatCompact, formatRelative } from '../../core/util/format';
import { BadgeComponent } from '../../shared/ui/badge';
import { ButtonComponent } from '../../shared/ui/button';
import { CalloutComponent } from '../../shared/ui/card';
import { DialogLayoutComponent } from '../../shared/ui/dialog/dialog-layout';
import { InputComponent } from '../../shared/ui/form/input';
import { SelectComponent, type SelectOption } from '../../shared/ui/form/select';
import { IconComponent } from '../../shared/ui/icon/icon';
import { ImportReviewComponent } from './import-review';

export interface IntrospectData {
  projectId: string;
  integration: Integration;
  environments: string[];
  existingToolNames: string[];
}

/** Reads a database schema over a read-only session and proposes tools for its tables. */
@Component({
  selector: 'mf-introspect-dialog',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CalloutComponent,
    DialogLayoutComponent,
    InputComponent,
    SelectComponent,
    IconComponent,
    ImportReviewComponent,
  ],
  template: `
    <mf-dialog
      [title]="'Introspect ' + data.integration.name"
      description="MCPForge connects with a read-only session, reads the schema and proposes tools. Nothing is saved until you apply."
    >
      @if (error(); as e) {
        <mf-callout tone="danger" [title]="e.title" class="mb-4" data-testid="introspect-error">{{
          e.detail
        }}</mf-callout>
      }
      @if (result(); as r) {
        <section class="mb-5">
          <h3 class="mf-section-title mb-2">
            Schema
            <span class="font-normal text-fg-subtle"
              >· {{ r.snapshot.engine
              }}{{ r.snapshot.database ? ' / ' + r.snapshot.database : '' }} ·
              {{ r.snapshot.tables.length }}
              {{ r.snapshot.tables.length === 1 ? 'object' : 'objects' }}</span
            >
          </h3>
          <ul
            class="max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line"
            data-testid="schema-tables"
          >
            @for (t of r.snapshot.tables; track tableKey(t)) {
              <li>
                <details class="group">
                  <summary
                    class="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[13px]"
                  >
                    <mf-icon
                      name="chevron-right"
                      class="size-3.5 text-fg-subtle transition-transform group-open:rotate-90"
                    />
                    <mf-icon
                      [name]="
                        t.kind === 'view' ? 'eye' : t.kind === 'collection' ? 'boxes' : 'table'
                      "
                      class="size-3.5 text-fg-subtle"
                    />
                    <span class="font-mono text-fg">{{ tableKey(t) }}</span>
                    @if (t.kind !== 'table') {
                      <mf-badge>{{ t.kind }}</mf-badge>
                    }
                    <span class="ml-auto text-xs text-fg-subtle">
                      {{ t.columns.length }} {{ t.columns.length === 1 ? 'column' : 'columns' }}
                      @if (t.rowEstimate !== undefined && t.rowEstimate !== null) {
                        · ~{{ compact(t.rowEstimate) }} rows
                      }
                    </span>
                  </summary>
                  <table class="mb-2 ml-9 w-[calc(100%-2.75rem)] text-xs">
                    <tbody>
                      @for (c of t.columns; track c.name) {
                        <tr class="border-t border-line/60">
                          <td class="py-1 pr-3 font-mono text-fg">
                            {{ c.name }}
                            @if (c.primaryKey) {
                              <mf-icon name="key" class="ml-1 inline size-3 text-warning" /><span
                                class="sr-only"
                                >(primary key)</span
                              >
                            }
                          </td>
                          <td class="py-1 pr-3 font-mono text-fg-muted">
                            {{ c.type }}{{ c.nullable ? '' : ' not null' }}
                          </td>
                          <td class="py-1 font-mono text-fg-subtle">{{ fkFor(t, c.name) }}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </details>
              </li>
            }
          </ul>
        </section>
        <mf-import-review #review [preview]="r" [existingToolNames]="data.existingToolNames" />
      } @else {
        <div class="space-y-4">
          <div class="grid gap-4 sm:grid-cols-2">
            <mf-select
              label="Environment"
              [options]="environmentOptions"
              [(value)]="environment"
              hint="Whose credentials are used to connect."
            />
            @if (data.integration.type === 'postgres' || data.integration.type === 'mysql') {
              <mf-input
                label="Schema"
                [optional]="true"
                [mono]="true"
                [(value)]="schema"
                [placeholder]="data.integration.type === 'postgres' ? 'public' : 'app'"
              />
            }
          </div>
          @if (data.integration.introspectedAt) {
            <p class="text-xs text-fg-subtle">
              Last introspected {{ relative(data.integration.introspectedAt) }}.
            </p>
          }
          <mf-callout tone="info" icon="shield-check"
            >Introspection never changes data, even when the integration allows writes. Proposed
            tools for inserts or updates are created as pending approval.</mf-callout
          >
        </div>
      }
      <ng-container dialogFooter>
        @if (result()) {
          <button
            mfButton
            variant="ghost"
            icon="arrow-left"
            type="button"
            class="mr-auto"
            (click)="result.set(null)"
          >
            Back
          </button>
          <button mfButton variant="ghost" type="button" (click)="ref.close()">Cancel</button>
          <button
            mfButton
            variant="primary"
            icon="plus"
            type="button"
            [loading]="busy()"
            [disabled]="!selectionCount()"
            (click)="apply()"
            data-testid="apply-introspection"
          >
            Create {{ selectionCount() }} {{ selectionCount() === 1 ? 'item' : 'items' }}
          </button>
        } @else {
          <button mfButton variant="ghost" type="button" (click)="ref.close()">Cancel</button>
          <button
            mfButton
            variant="primary"
            icon="scan-search"
            type="button"
            [loading]="busy()"
            (click)="run()"
            data-testid="run-introspection"
          >
            Read schema
          </button>
        }
      </ng-container>
    </mf-dialog>
  `,
})
export class IntrospectDialogComponent {
  protected readonly data = inject<IntrospectData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<ApplyImportResponse>>(DialogRef);
  private readonly api = inject(IntegrationsApi);
  private readonly toast = inject(ToastService);

  protected readonly environmentOptions: SelectOption<string>[] = this.data.environments.map(
    (e) => ({ value: e, label: e }),
  );
  protected readonly environment = signal<string>(this.data.environments[0] ?? DEFAULT_ENVIRONMENT);
  protected readonly schema = signal(
    this.data.integration.config.type === 'postgres' ||
      this.data.integration.config.type === 'mysql'
      ? (this.data.integration.config.defaultSchema ?? '')
      : '',
  );
  protected readonly busy = signal(false);
  protected readonly error = signal<ApiError | null>(null);
  protected readonly result = signal<IntrospectionResult | null>(null);
  private readonly review = viewChild<ImportReviewComponent>('review');
  protected readonly selectionCount = computed(() => {
    const s = this.review()?.selection();
    return s ? s.tools.length + s.resources.length : 0;
  });
  protected readonly compact = formatCompact;
  protected readonly relative = (iso: string) => formatRelative(iso);

  protected tableKey(t: DbTable): string {
    return t.schema ? `${t.schema}.${t.name}` : t.name;
  }

  protected fkFor(t: DbTable, column: string): string {
    const fk = t.foreignKeys.find((f) => f.columns.includes(column));
    return fk ? `→ ${fk.refTable}(${fk.refColumns.join(', ')})` : '';
  }

  protected run(): void {
    this.busy.set(true);
    this.error.set(null);
    this.api
      .introspect(this.data.projectId, this.data.integration.id, {
        environment: this.environment() || undefined,
        schema: this.schema().trim() || undefined,
      })
      .subscribe({
        next: (result) => {
          this.busy.set(false);
          this.result.set(result);
        },
        error: (err: unknown) => {
          this.busy.set(false);
          this.error.set(ApiError.from(err));
        },
      });
  }

  protected apply(): void {
    const selection = this.review()?.selection();
    if (!selection) return;
    this.busy.set(true);
    this.error.set(null);
    this.api
      .applyImport(this.data.projectId, { tools: selection.tools, resources: selection.resources })
      .subscribe({
        next: (result) => {
          this.busy.set(false);
          const n = result.tools.length + result.resources.length;
          this.toast.success(
            `Created ${n} ${n === 1 ? 'item' : 'items'} from ${this.data.integration.name}`,
          );
          this.ref.close(result);
        },
        error: (err: unknown) => {
          this.busy.set(false);
          this.error.set(ApiError.from(err));
        },
      });
  }
}
