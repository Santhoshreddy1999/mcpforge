import { expect, test as base } from '@playwright/test';
import { createState, MockApi, type Scenario } from './mock-api';

interface Options {
  /** Which backend state the mock starts with. */
  scenario: Scenario;
  /** Seed a refresh token so the app restores a session on load instead of showing the login page. */
  signedIn: boolean;
}

interface Fixtures {
  api: MockApi;
  /** Uncaught page errors, CSP violations and console errors collected during the test. */
  browserErrors: string[];
}

// Chromium logs every non-2xx response as a console error; those are asserted through the mock instead.
const IGNORED_CONSOLE = [/^Failed to load resource: the server responded with a status of/];

export const test = base.extend<Options & Fixtures>({
  scenario: ['bike-manager', { option: true }],
  signedIn: [true, { option: true }],

  browserErrors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      const text = message.text();
      // Monaco only warns (and silently runs language services on the main thread) when it cannot start a worker.
      if (message.type() === 'warning' && /web worker/i.test(text)) errors.push(`console: ${text}`);
      if (message.type() !== 'error') return;
      if (!IGNORED_CONSOLE.some((pattern) => pattern.test(text))) errors.push(`console: ${text}`);
    });
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (event) => {
        console.error(
          `CSP violation: ${event.violatedDirective} blocked ${event.blockedURI || 'inline'}`,
        );
      });
    });
    await use(errors);
  },

  api: [
    async ({ page, scenario, signedIn, browserErrors }, use) => {
      const api = new MockApi(createState(scenario));
      await api.install(page);
      if (signedIn) {
        await page.addInitScript(() => {
          if (!localStorage.getItem('mcpforge.refreshToken'))
            localStorage.setItem('mcpforge.refreshToken', 'rt_seed_e2e');
        });
      }
      await use(api);
      expect(api.unhandled, 'API requests without an e2e mock').toEqual([]);
      expect(browserErrors, 'browser errors').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
