import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, firstValueFrom } from 'rxjs';
import { ApiError } from '../../core/api/api-error';
import { ProjectsApi } from '../../core/api/projects.api';
import { ProjectContextService } from '../../core/context/project-context.service';
import type { ProjectDetail, ProjectSummary } from '../../core/models/api';
import { ToastService } from '../../core/notify/toast.service';
import { saveResponse } from '../../core/util/download';
import { ButtonComponent } from '../../shared/ui/button';
import { CalloutComponent } from '../../shared/ui/card';
import { ConfirmService } from '../../shared/ui/dialog/confirm';
import { DialogLayoutComponent } from '../../shared/ui/dialog/dialog-layout';
import { DialogService } from '../../shared/ui/dialog/dialog.service';
import { InputComponent } from '../../shared/ui/form/input';

interface CloneData {
  project: ProjectSummary;
  clone: (name: string) => Observable<ProjectDetail>;
}

@Component({
  selector: 'mf-clone-project-dialog',
  imports: [DialogLayoutComponent, InputComponent, ButtonComponent, CalloutComponent],
  template: `
    <mf-dialog
      title="Clone project"
      [description]="'Creates a copy of ' + data.project.name + ' in the same organization.'"
    >
      <form id="clone-form" (submit)="submit($event)">
        <mf-input label="New project name" [(value)]="name" [error]="error()" [required]="true" />
      </form>
      <mf-callout tone="neutral" class="mt-4" title="What gets copied">
        Tools, resources, prompts, integrations and settings are copied. Credentials, API keys and
        generated versions are not, and write tools return to <em>pending approval</em>.
      </mf-callout>
      <ng-container dialogFooter>
        <button mfButton variant="ghost" type="button" (click)="ref.close()">Cancel</button>
        <button
          mfButton
          variant="primary"
          type="submit"
          form="clone-form"
          icon="copy"
          [loading]="pending()"
        >
          Clone project
        </button>
      </ng-container>
    </mf-dialog>
  `,
})
export class CloneProjectDialogComponent {
  protected readonly data = inject<CloneData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<ProjectDetail>>(DialogRef);
  protected readonly name = signal(`${this.data.project.name} copy`);
  protected readonly pending = signal(false);
  protected readonly error = signal<string | null>(null);

  protected submit(event: Event): void {
    event.preventDefault();
    const name = this.name().trim();
    if (!name) {
      this.error.set('Give the copy a name.');
      return;
    }
    this.pending.set(true);
    this.error.set(null);
    this.data.clone(name).subscribe({
      next: (project) => this.ref.close(project),
      error: (err: unknown) => {
        this.pending.set(false);
        const e = ApiError.from(err);
        this.error.set(e.fieldError('name') ?? e.detail ?? e.title);
      },
    });
  }
}

/** Clone / archive / restore / export / delete flows shared by the project list and builder. */
@Injectable({ providedIn: 'root' })
export class ProjectActions {
  private readonly api = inject(ProjectsApi);
  private readonly dialogs = inject(DialogService);
  private readonly confirmService = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly context = inject(ProjectContextService);

  async clone(project: ProjectSummary): Promise<ProjectDetail | undefined> {
    const ref = this.dialogs.open<ProjectDetail, CloneData, CloneProjectDialogComponent>(
      CloneProjectDialogComponent,
      {
        data: { project, clone: (name) => this.api.clone(project.id, name) },
        width: '480px',
      },
    );
    const created = await firstValueFrom(ref.closed);
    if (created) {
      this.toast.success(
        'Project cloned',
        `${created.name} is ready. Write tools need approval again.`,
      );
      this.context.set(created.id);
      void this.router.navigate(['/projects', created.id, 'builder', 'overview']);
    }
    return created;
  }

  async archive(project: ProjectSummary): Promise<ProjectDetail | undefined> {
    const ok = await this.confirmService.confirm({
      title: `Archive ${project.name}?`,
      message:
        'Archived projects stay readable but are hidden from the default project list. You can restore them at any time.',
      confirmLabel: 'Archive project',
    });
    if (!ok) return undefined;
    return this.setStatus(project, 'ARCHIVED', 'Project archived');
  }

  restore(project: ProjectSummary): Promise<ProjectDetail | undefined> {
    return this.setStatus(project, 'ACTIVE', 'Project restored');
  }

  async delete(project: ProjectSummary): Promise<boolean> {
    const ok = await this.confirmService.confirm({
      title: `Delete ${project.name}?`,
      message: 'This permanently deletes the project and everything in it.',
      details: [
        'Running sandbox servers are stopped first.',
        'Tools, resources, prompts, integrations, credentials and generated versions are removed.',
        'Existing deployments outside MCPForge keep running but are no longer tracked.',
      ],
      typedConfirmation: project.slug || project.name,
      confirmLabel: 'Delete project',
      tone: 'danger',
    });
    if (!ok) return false;
    try {
      await firstValueFrom(this.api.delete(project.id));
      if (this.context.projectId() === project.id) this.context.clear();
      this.toast.success('Project deleted', `${project.name} and its servers were removed.`);
      return true;
    } catch (error) {
      this.toast.apiError(error, 'Couldn’t delete the project');
      return false;
    }
  }

  async export(project: ProjectSummary, format: 'yaml' | 'json'): Promise<void> {
    try {
      const response = await firstValueFrom(this.api.export(project.id, format));
      saveResponse(
        response,
        `${project.slug || 'mcpforge'}.${format === 'yaml' ? 'yaml' : 'json'}`,
      );
    } catch (error) {
      this.toast.apiError(error, 'Export failed');
    }
  }

  private async setStatus(
    project: ProjectSummary,
    status: 'ACTIVE' | 'ARCHIVED',
    message: string,
  ): Promise<ProjectDetail | undefined> {
    try {
      const updated = await firstValueFrom(this.api.update(project.id, { status }));
      this.toast.success(message, project.name);
      if (this.context.projectId() === project.id) this.context.reload();
      return updated;
    } catch (error) {
      this.toast.apiError(error, 'Couldn’t update the project');
      return undefined;
    }
  }
}
