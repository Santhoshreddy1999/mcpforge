import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { DOCUMENT } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { ApiError } from '../../core/api/api-error';
import { AccessApi, type KeyScope } from '../../core/api/access.api';
import type { ApiKeyCreated, ApiKeyScope } from '../../core/models/api';
import { ButtonComponent } from '../../shared/ui/button';
import { CalloutComponent } from '../../shared/ui/card';
import { CodeBlockComponent } from '../../shared/ui/code/code-block';
import { DialogLayoutComponent } from '../../shared/ui/dialog/dialog-layout';
import { CheckboxComponent } from '../../shared/ui/form/checkbox';
import { InputComponent } from '../../shared/ui/form/input';
import { SelectComponent, type SelectOption } from '../../shared/ui/form/select';

export interface ScopeInfo {
  scope: ApiKeyScope;
  label: string;
  description: string;
}

export const KEY_SCOPES: ScopeInfo[] = [
  {
    scope: 'projects:read',
    label: 'Read projects',
    description: 'Manifests, tools, versions, logs and monitoring.',
  },
  {
    scope: 'projects:write',
    label: 'Write projects',
    description: 'Edit tools and settings, import manifests, generate versions.',
  },
  {
    scope: 'servers:operate',
    label: 'Operate servers',
    description: 'Start, stop and deploy approved versions.',
  },
  {
    scope: 'ingest',
    label: 'Ingest telemetry',
    description: 'Send execution events from self-hosted servers.',
  },
  {
    scope: '*',
    label: 'Everything',
    description: 'All of the above. Prefer narrower scopes for automation.',
  },
];

export interface CreateKeyData {
  scope: KeyScope;
  scopeLabel: string;
}

/** Creates an API key; closes with the one-time secret. */
@Component({
  selector: 'mf-create-api-key',
  imports: [
    ButtonComponent,
    CalloutComponent,
    DialogLayoutComponent,
    CheckboxComponent,
    InputComponent,
    SelectComponent,
  ],
  template: `
    <mf-dialog
      title="Create API key"
      [description]="
        'For CI, scripts and self-hosted servers acting on ' +
        data.scopeLabel +
        '. Keys can never approve tools or versions.'
      "
    >
      <div class="space-y-5">
        <mf-input
          label="Name"
          placeholder="GitHub Actions deploy"
          [(value)]="name"
          [required]="true"
          [maxlength]="100"
          [error]="nameError()"
          data-testid="api-key-name"
        />
        <fieldset>
          <legend class="mf-label">Scopes</legend>
          <div class="space-y-2.5">
            @for (s of scopes; track s.scope) {
              <mf-checkbox
                [checked]="selected().has(s.scope)"
                (checkedChange)="toggle(s.scope, $event)"
                [description]="s.description"
                [disabled]="s.scope !== '*' && selected().has('*')"
              >
                {{ s.label }}
                <code class="ml-1 font-mono text-2xs text-fg-subtle">{{ s.scope }}</code>
              </mf-checkbox>
            }
          </div>
        </fieldset>
        <mf-select
          label="Expires"
          [options]="expiryOptions"
          [(value)]="expiry"
          hint="Expired keys stop working but stay listed for the audit trail."
        />
        @if (error(); as e) {
          <mf-callout tone="danger" [title]="e.title">{{ e.detail }}</mf-callout>
        }
      </div>
      <ng-container dialogFooter>
        <button mfButton variant="ghost" type="button" (click)="ref.close()">Cancel</button>
        <button
          mfButton
          variant="primary"
          icon="key-round"
          type="button"
          [loading]="busy()"
          [disabled]="!canCreate()"
          (click)="create()"
          data-testid="confirm-create-key"
        >
          Create key
        </button>
      </ng-container>
    </mf-dialog>
  `,
})
export class CreateApiKeyDialogComponent {
  protected readonly data = inject<CreateKeyData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<ApiKeyCreated>>(DialogRef);
  private readonly api = inject(AccessApi);

  protected readonly scopes = KEY_SCOPES;
  protected readonly expiryOptions: SelectOption<string>[] = [
    { value: '30', label: 'In 30 days' },
    { value: '90', label: 'In 90 days' },
    { value: '365', label: 'In a year' },
    { value: 'never', label: 'Never' },
  ];
  protected readonly name = signal('');
  protected readonly selected = signal<ReadonlySet<ApiKeyScope>>(
    new Set<ApiKeyScope>(['projects:read']),
  );
  protected readonly expiry = signal<string>('90');
  protected readonly busy = signal(false);
  protected readonly error = signal<ApiError | null>(null);
  protected readonly nameError = computed(() => this.error()?.fieldError('name') ?? null);
  protected readonly canCreate = computed(
    () => !!this.name().trim() && this.selected().size > 0 && !this.busy(),
  );

  protected toggle(scope: ApiKeyScope, on: boolean): void {
    this.selected.update((current) => {
      const next = new Set(current);
      if (on) next.add(scope);
      else next.delete(scope);
      if (scope === '*' && on) return new Set<ApiKeyScope>(['*']);
      return next;
    });
  }

  protected create(): void {
    if (!this.canCreate()) return;
    const days = this.expiry() === 'never' ? undefined : Number(this.expiry());
    this.busy.set(true);
    this.error.set(null);
    this.api
      .createApiKey(this.data.scope, {
        name: this.name().trim(),
        scopes: [...this.selected()],
        ...(days ? { expiresInDays: days } : {}),
      })
      .subscribe({
        next: (created) => {
          this.busy.set(false);
          this.ref.close(created);
        },
        error: (err: unknown) => {
          this.busy.set(false);
          this.error.set(ApiError.from(err));
        },
      });
  }
}

/** Shows a freshly created key exactly once. */
@Component({
  selector: 'mf-api-key-created',
  imports: [ButtonComponent, CalloutComponent, CodeBlockComponent, DialogLayoutComponent],
  template: `
    <mf-dialog
      title="Copy your new key"
      [description]="key.name + ' · ' + key.scopes.join(', ')"
      [closable]="false"
    >
      <mf-callout tone="warning" title="This is the only time the key is shown"
        >MCPForge stores only a hash. If you lose it, revoke the key and create a new
        one.</mf-callout
      >
      <div class="mt-4 space-y-4">
        <mf-code-block
          [code]="key.key"
          title="API key"
          language="text"
          copyLabel="Copy key"
          [wrap]="true"
          (copied)="copied.set(true)"
          data-testid="api-key-secret"
        />
        <mf-code-block [code]="usage" title="Usage" language="bash" [wrap]="true" />
      </div>
      <ng-container dialogFooter>
        <button
          mfButton
          [variant]="copied() ? 'primary' : 'secondary'"
          type="button"
          (click)="ref.close()"
          data-testid="close-key-dialog"
        >
          {{ copied() ? 'Done' : 'I’ve stored the key' }}
        </button>
      </ng-container>
    </mf-dialog>
  `,
})
export class ApiKeyCreatedDialogComponent {
  protected readonly key = inject<ApiKeyCreated>(DIALOG_DATA);
  protected readonly ref = inject(DialogRef);
  protected readonly copied = signal(false);
  protected readonly usage = `export MCPFORGE_API_KEY='<paste the key>'\ncurl -H "Authorization: Bearer $MCPFORGE_API_KEY" ${inject(DOCUMENT).location.origin}/api/v1/projects`;
}
