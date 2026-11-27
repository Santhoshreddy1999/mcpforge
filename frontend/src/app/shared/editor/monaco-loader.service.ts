import { DOCUMENT } from '@angular/common';
import { Injectable, Injector, effect, inject } from '@angular/core';
import type * as Monaco from 'monaco-editor';
import { environment } from '../../../environments/environment';
import { ThemeService } from '../../core/theme/theme.service';
import { MONACO_DARK, MONACO_LIGHT, defineMonacoThemes } from './monaco-theme';

export type MonacoApi = typeof Monaco;

interface AmdRequire {
  (deps: string[], onLoad: () => void, onError: (error: unknown) => void): void;
  config(options: { paths: Record<string, string> }): void;
}

interface MonacoWindow extends Window {
  monaco?: MonacoApi;
  require?: AmdRequire;
}

interface JsonSchemaRegistration {
  uri: string;
  fileMatch: string[];
  schema: unknown;
}

type JsonLanguageApi = { jsonDefaults: { setDiagnosticsOptions(options: unknown): void } };

/**
 * Loads the Monaco AMD build from `/assets/monaco/vs` on first use (it is not part of the
 * application bundles). Monaco's own bootstrap creates its web workers from blob: URLs, so
 * the CSP must allow `worker-src 'self' blob:`.
 */
@Injectable({ providedIn: 'root' })
export class MonacoLoaderService {
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly theme = inject(ThemeService);
  private loading: Promise<MonacoApi> | null = null;
  private readonly schemas = new Map<string, JsonSchemaRegistration>();
  private monaco: MonacoApi | null = null;

  load(): Promise<MonacoApi> {
    this.loading ??= this.bootstrap().catch((error: unknown) => {
      this.loading = null;
      throw error;
    });
    return this.loading;
  }

  get themeName(): string {
    return this.theme.resolved() === 'dark' ? MONACO_DARK : MONACO_LIGHT;
  }

  /** Registers (or replaces) a JSON schema used for validation/completion of matching models. */
  registerJsonSchema(registration: JsonSchemaRegistration): void {
    this.schemas.set(registration.uri, registration);
    this.applySchemas();
  }

  unregisterJsonSchema(uri: string): void {
    if (this.schemas.delete(uri)) this.applySchemas();
  }

  private applySchemas(): void {
    const monaco = this.monaco;
    if (!monaco) return;
    const json = jsonApi(monaco);
    json?.jsonDefaults.setDiagnosticsOptions({
      validate: true,
      allowComments: false,
      enableSchemaRequest: false,
      schemaValidation: 'error',
      schemas: [...this.schemas.values()],
    });
  }

  private async bootstrap(): Promise<MonacoApi> {
    const win = this.document.defaultView as MonacoWindow | null;
    if (!win) throw new Error('Monaco needs a browser environment.');
    if (!win.monaco?.editor) {
      const base = new URL(environment.monacoBaseUrl, this.document.baseURI).href.replace(
        /\/$/,
        '',
      );
      if (!win.require?.config) await this.loadScript(`${base}/loader.js`);
      const amd = win.require;
      if (!amd?.config) throw new Error('The Monaco loader did not initialise.');
      amd.config({ paths: { vs: base } });
      await new Promise<void>((resolve, reject) =>
        amd(['vs/editor/editor.main'], () => resolve(), reject),
      );
    }
    const monaco = win.monaco;
    if (!monaco?.editor) throw new Error('Monaco failed to load.');
    this.monaco = monaco;
    defineMonacoThemes(monaco);
    monaco.editor.setTheme(this.themeName);
    effect(
      () => monaco.editor.setTheme(this.theme.resolved() === 'dark' ? MONACO_DARK : MONACO_LIGHT),
      { injector: this.injector },
    );
    this.applySchemas();
    return monaco;
  }

  private loadScript(src: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const script = this.document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Could not load ${src}`));
      this.document.head.appendChild(script);
    });
  }
}

export function jsonApi(monaco: MonacoApi): JsonLanguageApi | undefined {
  const api = monaco as unknown as {
    json?: JsonLanguageApi;
    languages: { json?: JsonLanguageApi };
  };
  return api.json ?? api.languages.json;
}
