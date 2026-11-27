import { Component, input, output } from '@angular/core';
import { ButtonComponent } from '../../shared/ui/button';
import { CalloutComponent } from '../../shared/ui/card';
import { IconComponent } from '../../shared/ui/icon/icon';
import type { SettingsDraft } from './settings-draft';

/** Sticky "unsaved changes" bar plus conflict/error callouts for a {@link SettingsDraft}. */
@Component({
  selector: 'mf-save-bar',
  imports: [ButtonComponent, CalloutComponent, IconComponent],
  host: { class: 'contents' },
  template: `
    @let s = state();
    @if (s.conflict()) {
      <mf-callout
        tone="danger"
        title="Someone else changed this project"
        class="mt-4"
        data-testid="settings-conflict"
      >
        Your edits were not saved because the project changed since you opened it. Reload to get the
        latest version, then reapply your changes.
        <div class="mt-2">
          <button mfButton size="sm" icon="refresh-cw" type="button" (click)="s.reloadLatest()">
            Reload latest
          </button>
        </div>
      </mf-callout>
    }
    @if (s.error(); as e) {
      <mf-callout tone="danger" [title]="e.title" class="mt-4">{{ e.detail }}</mf-callout>
    }
    @if (s.dirty() || s.saving()) {
      <div
        class="sticky bottom-3 z-10 mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-overlay/95 px-4 py-2.5 shadow-pop backdrop-blur animate-slide-up"
        role="region"
        aria-label="Unsaved changes"
      >
        <mf-icon name="circle-dot" class="size-4 text-warning" />
        <span class="text-[13px] text-fg">{{ invalid() || 'You have unsaved changes.' }}</span>
        <span class="ml-auto flex items-center gap-2">
          <button
            mfButton
            variant="ghost"
            size="sm"
            type="button"
            [disabled]="s.saving()"
            (click)="s.discard()"
          >
            Discard
          </button>
          <button
            mfButton
            variant="primary"
            size="sm"
            icon="save"
            type="button"
            [loading]="s.saving()"
            [disabled]="!!invalid() || !canSave()"
            (click)="saved.emit()"
            data-testid="save-settings"
          >
            Save changes
          </button>
        </span>
      </div>
    }
  `,
})
export class SaveBarComponent {
  readonly state = input.required<SettingsDraft>();
  /** Validation message that blocks saving. */
  readonly invalid = input<string | null>(null);
  readonly canSave = input(true);
  readonly saved = output<void>();
}
