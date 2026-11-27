import { computed, inject, linkedSignal, signal, untracked, type Signal } from '@angular/core';
import { ApiError } from '../../core/api/api-error';
import { ProjectsApi } from '../../core/api/projects.api';
import { ProjectContextService } from '../../core/context/project-context.service';
import type { ProjectDetail, ProjectSettings } from '../../core/models/api';
import { ToastService } from '../../core/notify/toast.service';
import { stableStringify } from '../../core/util/json';

interface Baseline {
  projectId: string;
  version: number;
  settings: ProjectSettings;
}

export interface SettingsDraft {
  /** The project being edited, once loaded. */
  readonly project: Signal<ProjectDetail | null>;
  readonly draft: Signal<ProjectSettings | null>;
  readonly dirty: Signal<boolean>;
  readonly saving: Signal<boolean>;
  /** Set when the project changed on the server since editing started (optimistic lock). */
  readonly conflict: Signal<boolean>;
  readonly error: Signal<ApiError | null>;
  update(fn: (settings: ProjectSettings) => ProjectSettings): void;
  save(successMessage?: string): Promise<boolean>;
  discard(): void;
  /** Drops local edits and loads the latest server copy after a conflict. */
  reloadLatest(): void;
}

/**
 * Local, optimistic-locked copy of a project's settings. Server updates replace the draft only
 * while it has no edits, so a background reload never wipes what the user is typing.
 * Must be called in an injection context.
 */
export function settingsDraft(projectId: Signal<string>): SettingsDraft {
  const context = inject(ProjectContextService);
  const api = inject(ProjectsApi);
  const toast = inject(ToastService);

  const project = computed(() => {
    const p = context.current();
    return p && p.id === projectId() ? p : null;
  });
  const differs = (a: ProjectSettings | null, b: ProjectSettings) =>
    !!a && stableStringify(a) !== stableStringify(b);
  /** Plain flag (not derived from `draft`) so the baseline computation can't form a cycle. */
  const touched = signal(false);

  const baseline = linkedSignal<ProjectDetail | null, Baseline | null>({
    source: project,
    computation: (p, previous) => {
      const kept = previous?.value ?? null;
      if (!p) return kept;
      if (kept && kept.projectId === p.id && (kept.version === p.version || untracked(touched)))
        return kept;
      return { projectId: p.id, version: p.version, settings: structuredClone(p.settings) };
    },
  });
  const draft = linkedSignal<Baseline | null, ProjectSettings | null>({
    source: baseline,
    computation: (b) => (b ? structuredClone(b.settings) : null),
  });
  const dirty = computed(() => {
    const b = baseline();
    return !!b && differs(draft(), b.settings);
  });
  const saving = signal(false);
  const conflict = signal(false);
  const error = signal<ApiError | null>(null);

  return {
    project,
    draft,
    dirty,
    saving,
    conflict,
    error,
    update(fn) {
      draft.update((d) => (d ? fn(structuredClone(d)) : d));
      touched.set(true);
      error.set(null);
    },
    save(successMessage = 'Settings saved') {
      const b = baseline();
      const d = draft();
      if (!b || !d) return Promise.resolve(false);
      saving.set(true);
      error.set(null);
      return new Promise<boolean>((resolve) => {
        api.updateSettings(b.projectId, d, b.version).subscribe({
          next: (saved) => {
            saving.set(false);
            conflict.set(false);
            touched.set(false);
            baseline.set({
              projectId: saved.id,
              version: saved.version,
              settings: structuredClone(saved.settings),
            });
            context.reload();
            toast.success(successMessage);
            resolve(true);
          },
          error: (err: unknown) => {
            saving.set(false);
            const e = ApiError.from(err);
            if (e.status === 409) conflict.set(true);
            else error.set(e);
            resolve(false);
          },
        });
      });
    },
    discard() {
      const b = baseline();
      if (b) draft.set(structuredClone(b.settings));
      touched.set(false);
      error.set(null);
    },
    reloadLatest() {
      conflict.set(false);
      touched.set(false);
      error.set(null);
      baseline.set(null);
      context.reload();
    },
  };
}
