import { DOCUMENT } from '@angular/common';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { readStored, writeStored } from '../util/storage';

export type ThemePreference = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';

const THEME_KEY = 'mcpforge.theme';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  private readonly media =
    this.document.defaultView?.matchMedia?.('(prefers-color-scheme: light)') ?? null;
  private readonly systemPrefersLight = signal(this.media?.matches ?? false);

  readonly preference = signal<ThemePreference>(parsePreference(readStored(THEME_KEY)));
  readonly resolved = computed<ResolvedTheme>(() => {
    const pref = this.preference();
    if (pref === 'system') return this.systemPrefersLight() ? 'light' : 'dark';
    return pref;
  });

  constructor() {
    this.media?.addEventListener?.('change', (event) => this.systemPrefersLight.set(event.matches));
    effect(() => {
      const theme = this.resolved();
      const root = this.document.documentElement;
      root.classList.remove('dark', 'light');
      root.classList.add(theme);
      this.document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', theme === 'dark' ? '#09090b' : '#fafafa');
    });
  }

  set(preference: ThemePreference): void {
    this.preference.set(preference);
    writeStored(THEME_KEY, preference);
  }

  toggle(): void {
    this.set(this.resolved() === 'dark' ? 'light' : 'dark');
  }
}

function parsePreference(value: string | null): ThemePreference {
  return value === 'light' || value === 'system' || value === 'dark' ? value : 'dark';
}
