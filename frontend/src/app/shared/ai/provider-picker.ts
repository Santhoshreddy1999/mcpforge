import { Component, computed, effect, inject, model, untracked } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { AiApi } from '../../core/api/ai.api';
import type { AiProvider, AiProviderId } from '../../core/models/api';
import { ComboboxComponent, type ComboboxOption } from '../ui/form/combobox';
import { SelectComponent, type SelectOption } from '../ui/form/select';

/** Provider + model selection backed by `GET /ai/providers`. Unconfigured providers are disabled. */
@Component({
  selector: 'mf-provider-picker',
  imports: [SelectComponent, ComboboxComponent],
  host: { class: 'grid gap-3 sm:grid-cols-2' },
  template: `
    <mf-select
      label="Provider"
      [options]="providerOptions()"
      [(value)]="provider"
      [hint]="providerHint()"
      [disabled]="providers.isLoading()"
      data-testid="ai-provider"
    />
    <mf-combobox
      label="Model"
      [options]="modelOptions()"
      [allowCustom]="true"
      [mono]="true"
      [(value)]="modelName"
      [disabled]="!provider() || provider() === 'offline'"
      [hint]="provider() === 'offline' ? 'Deterministic heuristics; no model involved.' : null"
    />
  `,
})
export class ProviderPickerComponent {
  private readonly api = inject(AiApi);

  readonly provider = model<AiProviderId | ''>('');
  readonly modelName = model('');

  protected readonly providers = rxResource({
    stream: () => this.api.providers(),
    defaultValue: [] as AiProvider[],
  });

  protected readonly providerOptions = computed<SelectOption<AiProviderId>[]>(() =>
    this.list().map((p) => ({
      value: p.id,
      label: p.configured || p.id === 'offline' ? p.name : `${p.name} (not configured)`,
      disabled: !p.configured && p.id !== 'offline',
    })),
  );

  protected readonly modelOptions = computed<ComboboxOption[]>(() => {
    const p = this.current();
    return (p?.models ?? []).map((m) => ({
      value: m,
      description: m === p?.defaultModel ? 'Default' : undefined,
    }));
  });

  private readonly list = computed(() => this.providers.value() ?? []);
  private readonly current = computed(
    () => this.list().find((p) => p.id === this.provider()) ?? null,
  );

  protected readonly providerHint = computed(() => {
    if (this.providers.error())
      return 'Providers couldn’t be loaded; the platform default is used.';
    const unconfigured = this.list().filter((p) => !p.configured && p.id !== 'offline');
    return unconfigured.length
      ? 'Provider API keys are platform settings held by the generator service.'
      : null;
  });

  constructor() {
    // Pick the first configured provider once the list arrives, and keep the model in sync.
    effect(() => {
      const list = this.list();
      if (!list.length) return;
      untracked(() => {
        const selected = list.find((p) => p.id === this.provider());
        if (!selected || (!selected.configured && selected.id !== 'offline')) {
          const preferred =
            list.find((p) => p.configured && p.id !== 'offline') ??
            list.find((p) => p.id === 'offline') ??
            list[0];
          this.provider.set(preferred.id);
        }
      });
    });

    effect(() => {
      const p = this.current();
      untracked(() => {
        if (p && (!this.modelName() || !p.models.includes(this.modelName())))
          this.modelName.set(p.defaultModel);
      });
    });
  }
}
