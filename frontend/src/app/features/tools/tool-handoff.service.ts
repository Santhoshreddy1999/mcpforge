import { Injectable } from '@angular/core';
import type { ToolSpec } from '../../core/models/manifest';

/** Passes a generated tool definition (e.g. from the AI assistant) to the "new tool" editor. */
@Injectable({ providedIn: 'root' })
export class ToolHandoffService {
  private pending: { projectId: string; spec: ToolSpec } | null = null;

  offer(projectId: string, spec: ToolSpec): void {
    this.pending = { projectId, spec: structuredClone(spec) };
  }

  take(projectId: string): ToolSpec | null {
    const pending = this.pending;
    if (!pending || pending.projectId !== projectId) return null;
    this.pending = null;
    return pending.spec;
  }
}
