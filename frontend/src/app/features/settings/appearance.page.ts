import { Component, computed, inject } from '@angular/core';
import { ThemeService, type ThemePreference } from '../../core/theme/theme.service';
import { CardComponent } from '../../shared/ui/card';
import { RadioGroupComponent, type RadioOption } from '../../shared/ui/form/radio-group';

@Component({
  selector: 'mf-appearance-settings',
  imports: [CardComponent, RadioGroupComponent],
  template: `
    <mf-card
      title="Theme"
      description="Stored in this browser. The dark theme is tuned for long sessions in the editor."
    >
      <mf-radio-group
        label="Color theme"
        variant="cards"
        [columns]="3"
        [options]="options"
        [value]="theme.preference()"
        (valueChange)="set($event)"
        data-testid="theme-options"
      />
      <p class="mt-4 text-xs text-fg-subtle">
        Currently showing the {{ theme.resolved() }} theme{{
          theme.preference() === 'system' ? ', following your operating system' : ''
        }}. Animations are reduced automatically when your OS asks for reduced motion.
      </p>
    </mf-card>
    <mf-card class="mt-4" title="Keyboard" icon="command">
      <dl class="grid gap-3 text-[13px] sm:grid-cols-2">
        @for (k of shortcuts; track k.label) {
          <div
            class="flex items-center justify-between gap-3 rounded-md border border-line px-3 py-2"
          >
            <dt class="text-fg-muted">{{ k.label }}</dt>
            <dd class="font-mono text-xs text-fg">{{ k.keys }}</dd>
          </div>
        }
      </dl>
    </mf-card>
  `,
})
export class AppearanceSettingsPage {
  protected readonly theme = inject(ThemeService);

  protected readonly options: RadioOption<ThemePreference>[] = [
    { value: 'dark', label: 'Dark', description: 'Deep surfaces, violet accents.', icon: 'moon' },
    { value: 'light', label: 'Light', description: 'Bright surfaces for daylight.', icon: 'sun' },
    {
      value: 'system',
      label: 'System',
      description: 'Match the operating system.',
      icon: 'monitor',
    },
  ];
  protected readonly shortcuts = [
    { label: 'Command palette', keys: 'Ctrl / ⌘ + K' },
    { label: 'Send an AI message', keys: 'Ctrl / ⌘ + Enter' },
    { label: 'Save in editors', keys: 'Ctrl / ⌘ + S' },
    { label: 'Close dialogs and drawers', keys: 'Esc' },
  ];
  protected readonly resolved = computed(() => this.theme.resolved());

  protected set(value: ThemePreference | null): void {
    if (value) this.theme.set(value);
  }
}
