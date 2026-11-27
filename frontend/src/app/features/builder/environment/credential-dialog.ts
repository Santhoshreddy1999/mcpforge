import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, computed, inject, signal } from '@angular/core';
import { ApiError } from '../../../core/api/api-error';
import { CredentialsApi } from '../../../core/api/credentials.api';
import type { Credential } from '../../../core/models/api';
import { ToastService } from '../../../core/notify/toast.service';
import { ButtonComponent } from '../../../shared/ui/button';
import { CalloutComponent } from '../../../shared/ui/card';
import { DialogLayoutComponent } from '../../../shared/ui/dialog/dialog-layout';
import { guardDialogClose } from '../../../shared/ui/dialog/guarded-close';
import { InputComponent } from '../../../shared/ui/form/input';
import { SelectComponent, type SelectOption } from '../../../shared/ui/form/select';
import { IconButtonComponent } from '../../../shared/ui/icon-button';
import { SegmentedComponent, type SegmentOption } from '../../../shared/ui/tabs';

export interface CredentialDialogData {
  projectId: string;
  /** Rotate this credential instead of creating one. */
  credential?: Credential;
  envVar?: string;
  name?: string;
  environment?: string | null;
  environments: string[];
}

type Source = 'value' | 'external';
const SOURCES: SegmentOption<Source>[] = [
  { value: 'value', label: 'Secret value', icon: 'lock' },
  { value: 'external', label: 'External reference', icon: 'link' },
];
const ENV_VAR_PATTERN = /^[A-Z][A-Z0-9_]{0,99}$/;
const ALL = '__all__';

@Component({
  selector: 'mf-credential-dialog',
  imports: [
    ButtonComponent,
    CalloutComponent,
    DialogLayoutComponent,
    InputComponent,
    SelectComponent,
    IconButtonComponent,
    SegmentedComponent,
  ],
  template: `
    <mf-dialog
      [title]="rotating ? 'Rotate ' + data.credential!.name : 'Add secret'"
      [description]="
        rotating
          ? 'The new value replaces the old one immediately. Restart running servers to pick it up.'
          : 'Encrypted with AES-256-GCM. After saving, only a fingerprint and the last four characters are shown.'
      "
    >
      @if (error(); as e) {
        <mf-callout tone="danger" [title]="e.title" class="mb-4">{{ e.detail }}</mf-callout>
      }
      <div class="space-y-4">
        <div class="grid gap-4 sm:grid-cols-2">
          <mf-input
            label="Name"
            [required]="true"
            [(value)]="name"
            [error]="shown().name"
            placeholder="GitHub token"
            data-testid="credential-name"
          />
          <mf-input
            label="Environment variable"
            [mono]="true"
            [required]="true"
            [value]="envVar()"
            (valueChange)="envVar.set($event.toUpperCase())"
            [readonly]="rotating"
            [error]="shown().envVar"
            placeholder="GITHUB_TOKEN"
            data-testid="credential-env-var"
          />
        </div>
        @if (!rotating) {
          <mf-select
            label="Environment"
            [options]="environmentOptions"
            [(value)]="environment"
            hint="Environment-specific secrets win over “All environments”."
          />
        }
        <mf-segmented [options]="sources" [(value)]="source" label="Secret source" />
        @if (source() === 'value') {
          <div class="flex items-end gap-2">
            <mf-input
              class="flex-1"
              label="Value"
              [type]="reveal() ? 'text' : 'password'"
              [mono]="true"
              [required]="true"
              autocomplete="new-password"
              [(value)]="value"
              [error]="shown().value"
              data-testid="credential-value"
            />
            <button
              mfIconButton
              [icon]="reveal() ? 'eye-off' : 'eye'"
              [label]="reveal() ? 'Hide value' : 'Show value'"
              type="button"
              class="mb-0.5"
              (click)="reveal.set(!reveal())"
            ></button>
          </div>
        } @else {
          <mf-input
            label="Reference"
            [mono]="true"
            [required]="true"
            [(value)]="externalRef"
            [error]="shown().externalRef"
            placeholder="vault://kv/mcp/bike-manager#github_token"
            hint="MCPForge stores only the reference; your deployment platform injects the value."
          />
        }
      </div>
      <ng-container dialogFooter>
        <button mfButton variant="ghost" type="button" (click)="cancel()">Cancel</button>
        <button
          mfButton
          variant="primary"
          icon="lock"
          type="button"
          [loading]="saving()"
          (click)="save()"
          data-testid="save-credential"
        >
          {{ rotating ? 'Rotate secret' : 'Save secret' }}
        </button>
      </ng-container>
    </mf-dialog>
  `,
})
export class CredentialDialogComponent {
  protected readonly data = inject<CredentialDialogData>(DIALOG_DATA);
  private readonly ref = inject<DialogRef<Credential>>(DialogRef);
  private readonly api = inject(CredentialsApi);
  private readonly toast = inject(ToastService);

  protected readonly rotating = !!this.data.credential;
  protected readonly sources = SOURCES;
  protected readonly environmentOptions: SelectOption<string>[] = [
    { value: ALL, label: 'All environments' },
    ...this.data.environments.map((e) => ({ value: e, label: e })),
  ];
  protected readonly name = signal(this.data.credential?.name ?? this.data.name ?? '');
  protected readonly envVar = signal(this.data.credential?.envVar ?? this.data.envVar ?? '');
  protected readonly environment = signal<string>(this.data.environment ?? ALL);
  protected readonly source = signal<Source>(
    this.data.credential?.provider === 'EXTERNAL' ? 'external' : 'value',
  );
  protected readonly value = signal('');
  protected readonly externalRef = signal('');
  protected readonly reveal = signal(false);
  protected readonly saving = signal(false);
  protected readonly attempted = signal(false);
  protected readonly error = signal<ApiError | null>(null);
  protected readonly cancel = async () => {
    if (await this.canClose()) this.ref.close();
  };
  private readonly canClose = guardDialogClose(() => !!this.value() || !!this.externalRef().trim());

  private readonly errors = computed(() => {
    const out: Partial<Record<'name' | 'envVar' | 'value' | 'externalRef', string>> = {};
    if (!this.name().trim()) out.name = 'Give the secret a name you’ll recognise.';
    if (!ENV_VAR_PATTERN.test(this.envVar()))
      out.envVar = 'Uppercase letters, digits and underscores, starting with a letter.';
    if (this.source() === 'value' && !this.value()) out.value = 'Enter the secret value.';
    if (this.source() === 'external' && !this.externalRef().trim())
      out.externalRef = 'Enter the reference.';
    return out;
  });
  protected readonly shown = computed(() => (this.attempted() ? this.errors() : {}));

  protected save(): void {
    this.attempted.set(true);
    if (Object.keys(this.errors()).length) return;
    const secret =
      this.source() === 'value'
        ? { value: this.value() }
        : { externalRef: this.externalRef().trim() };
    const existing = this.data.credential;
    const env = this.environment();
    const request = existing
      ? this.api.rotate(this.data.projectId, existing.id, { ...secret, name: this.name().trim() })
      : this.api.create(this.data.projectId, {
          name: this.name().trim(),
          envVar: this.envVar(),
          environment: env === ALL ? undefined : env,
          ...secret,
        });
    this.saving.set(true);
    this.error.set(null);
    request.subscribe({
      next: (credential) => {
        this.saving.set(false);
        this.value.set('');
        this.toast.success(
          existing ? `${credential.name} rotated` : `${credential.name} saved`,
          `${credential.envVar} is ready for the next server start.`,
        );
        this.ref.close(credential);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.error.set(ApiError.from(err));
      },
    });
  }
}
