import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, computed, inject, signal } from '@angular/core';
import { ApiError } from '../../../core/api/api-error';
import { VersionsApi } from '../../../core/api/versions.api';
import type { LintReport, ServerVersion } from '../../../core/models/api';
import { ToastService } from '../../../core/notify/toast.service';
import { ButtonComponent } from '../../../shared/ui/button';
import { CalloutComponent } from '../../../shared/ui/card';
import { DialogLayoutComponent } from '../../../shared/ui/dialog/dialog-layout';
import { InputComponent } from '../../../shared/ui/form/input';
import { TextareaComponent } from '../../../shared/ui/form/textarea';
import { LintReportComponent } from '../../../shared/ui/lint-report';

export interface GenerateDialogData {
  projectId: string;
  suggestedSemver: string;
  takenSemvers: string[];
}

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** Next patch version after `semver` (pre-release suffixes are dropped). */
export function bumpPatch(semver: string | null | undefined): string {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(semver ?? '');
  if (!match) return '0.1.0';
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
}

@Component({
  selector: 'mf-generate-dialog',
  imports: [
    ButtonComponent,
    CalloutComponent,
    DialogLayoutComponent,
    InputComponent,
    TextareaComponent,
    LintReportComponent,
  ],
  template: `
    <mf-dialog
      title="Generate a version"
      description="Freezes the current project into a complete, runnable server. You can run it in the sandbox right away; deployments need an admin to approve it."
    >
      @if (lint(); as report) {
        <mf-callout tone="danger" title="Fix these lint errors first" class="mb-4"
          >The generator refused to build because the manifest has errors.</mf-callout
        >
        <div class="mb-4"><mf-lint-report [report]="report" [limit]="10" /></div>
      } @else if (error(); as e) {
        <mf-callout tone="danger" [title]="e.title" class="mb-4">{{ e.detail }}</mf-callout>
      }
      <div class="space-y-4">
        <mf-input
          label="Version"
          [mono]="true"
          [required]="true"
          [(value)]="semver"
          [error]="semverError()"
          hint="Semantic version, e.g. 1.4.0 or 2.0.0-rc.1."
          data-testid="version-semver"
        />
        <mf-textarea
          label="Changelog"
          [optional]="true"
          [rows]="4"
          [(value)]="changelog"
          placeholder="Added bike_maintenance_history; tightened create_booking validation."
          [maxlength]="4000"
        />
      </div>
      <ng-container dialogFooter>
        <button mfButton variant="ghost" type="button" (click)="ref.close()">Cancel</button>
        <button
          mfButton
          variant="primary"
          icon="hammer"
          type="button"
          [loading]="busy()"
          [disabled]="!!semverError()"
          (click)="generate()"
          data-testid="confirm-generate"
        >
          Generate
        </button>
      </ng-container>
    </mf-dialog>
  `,
})
export class GenerateDialogComponent {
  protected readonly data = inject<GenerateDialogData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<ServerVersion>>(DialogRef);
  private readonly api = inject(VersionsApi);
  private readonly toast = inject(ToastService);

  protected readonly semver = signal(this.data.suggestedSemver);
  protected readonly changelog = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<ApiError | null>(null);
  protected readonly lint = signal<LintReport | null>(null);
  protected readonly semverError = computed(() => {
    const v = this.semver().trim();
    if (!SEMVER.test(v)) return 'Use MAJOR.MINOR.PATCH, optionally with a pre-release like -rc.1.';
    if (this.data.takenSemvers.includes(v)) return `Version ${v} already exists.`;
    return null;
  });

  protected generate(): void {
    if (this.semverError()) return;
    this.busy.set(true);
    this.error.set(null);
    this.lint.set(null);
    this.api
      .generate(this.data.projectId, {
        semver: this.semver().trim(),
        changelog: this.changelog().trim() || undefined,
      })
      .subscribe({
        next: (version) => {
          this.busy.set(false);
          this.toast.success(
            `Version ${version.semver} generated`,
            `${version.toolCount} tools · ${version.fileCount} files. Review the code, then ask an admin to approve it.`,
          );
          this.ref.close(version);
        },
        error: (err: unknown) => {
          this.busy.set(false);
          const e = ApiError.from(err);
          if (e.lint) this.lint.set(e.lint);
          else this.error.set(e);
        },
      });
  }
}
