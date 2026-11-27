# MCPForge frontend

The web app of MCPForge: design MCP servers (tools, resources, prompts, integrations), let the AI
builder draft them, generate and review versions, run them in a sandbox, try them in the
Playground, deploy approved versions and watch them in Monitoring.

Angular 22 (standalone components, zoneless change detection, signals, `rxResource`), Tailwind CSS 4,
Angular CDK, Monaco Editor, lucide icons, self-hosted Inter and JetBrains Mono. Charts are plain SVG
components; there is no other UI library.

The app talks only to the Management API described in [`docs/api/management-api.md`](../docs/api/management-api.md).
DTOs live in `src/app/core/models/api.ts` and mirror that document field by field; manifest types in
`src/app/core/models/manifest.ts` mirror `shared/schemas/mcpforge-manifest.schema.json`.

## Quick start

Requirements: Node 22 and npm 10. A backend on `http://localhost:8090` for anything beyond the login page.

```bash
npm ci
npm start            # http://localhost:4310, /api proxied to http://localhost:8090 (proxy.conf.json)
```

Create an account on the register page (the backend allows registration unless disabled) or sign in.

## Scripts

| Command | What it does |
| --- | --- |
| `npm start` | Dev server on `0.0.0.0:4310` with the API proxy |
| `npm run build` | Production build into `dist/mcpforge-frontend/browser` (fails on budget errors) |
| `npm test` | Unit tests once (Vitest through `@angular/build:unit-test`, jsdom) |
| `npm run test:watch` | Unit tests in watch mode |
| `npm run e2e` | Production build, then the Playwright suite |
| `npm run e2e:only` | Playwright suite against the existing build |
| `npm run typecheck:e2e` | Type-checks the e2e code and fixtures against the app's DTO types |
| `npm run sync:schema` / `check:schema` | Copy / verify the vendored manifest JSON Schema (runs before start, build and test) |
| `npm run format` | Prettier |

The manifest JSON Schema is vendored into `src/app/shared/schema/` so builds whose context is only
`frontend/` (the Docker image) still have it; `sync:schema` refreshes it from `../shared/schemas`.

## Layout

```
src/
  index.html, main.ts, styles.css      theme tokens (CSS variables), Tailwind layers, component classes
  environments/                        apiBaseUrl, Grafana/Prometheus links, Monaco base URL
  app/
    app.config.ts, app.routes.ts       providers, lazy routes, auth guards
    core/
      api/                             one service per API area, ApiError, interceptors, HTTP context flags
      auth/                            session (single-flight refresh), token storage, guards, interceptor
      context/                         current organization / project (top-bar switchers, URL ?project=)
      models/                          API DTOs and manifest types
      notify/, theme/, util/           toasts, light/dark theme, formatting, manifest text helpers, polling
    layout/                            shell, sidebar + mobile drawer, top bar, command palette (Ctrl K)
    shared/
      ui/                              buttons, form controls, cards, tables, dialogs, tabs, charts, states…
      schema/                          JSON Schema validator, parameter builder, schema-driven forms
      editor/                          Monaco loader, code editor, diff editor
      ai/, mcp/, markdown/             AI provider picker, execution results, sanitized markdown
    features/
      auth/                            login, register
      overview/                        dashboard
      projects/                        list, create (wizard, templates, AI builder, import)
      builder/                         MCP Builder tabs: overview, tools, resources, prompts, integrations,
                                       auth & security, environment & secrets, manifest, code, versions, server
      tools/                           tool registry and the tool editor
      integrations/                    integrations across projects, OpenAPI import, DB introspection
      playground/                      MCP client with catalog, schema forms and a live JSON-RPC trace
      deployments/                     list, create dialog, detail with timeline/logs/artifacts
      monitoring/                      organization and project monitoring
      assistant/                       AI assistant (explain, review, generate tests, …)
      settings/                        profile, password, appearance, organization, project access, API keys, system
e2e/                                   Playwright specs, contract-shaped fixtures and the API mock
nginx/                                 nginx config template and security headers for the Docker image
public/                                favicon, theme-init.js (applies the stored theme before first paint)
```

## How the app uses the API

* `environment.apiBaseUrl` is `/api/v1`; in development `proxy.conf.json` forwards `/api` to
  `http://localhost:8090`, in the Docker image nginx does.
* Interceptors run as `errorInterceptor → authInterceptor`. The auth interceptor adds the bearer
  token, refreshes it first when it expires within 20 seconds and, on a `401`, refreshes once
  (concurrent requests share a single refresh call) and retries the request once. If the refresh is
  rejected the session ends and the user is sent to the login page with a return URL.
* The error interceptor turns failures into `ApiError` (RFC 9457 problem details: `code`, field
  `errors`, `lint`, `Retry-After`) and shows a toast unless the call opted out with the
  `SILENT_ERRORS` context flag (used where the page shows the error inline, e.g. forms and the AI
  builder).
* Changing data is polled with RxJS only while it can change: deployments in a transitional state,
  the deployment detail, followed server logs and the Playground trace (paused while the tab is hidden).
* The current project follows the URL (`/projects/:id/...`, or `?project=` on cross-project pages
  such as the Playground and settings) and the top-bar switcher, and is remembered across reloads.

### Token storage

The access token is kept in memory only. The refresh token is stored in `localStorage`
(`mcpforge.refreshToken`) so a page reload or a new tab keeps the session.

Trade-off: anything stored in `localStorage` is readable by script running on the origin, so an XSS
bug could steal the refresh token. The alternatives were an `HttpOnly` refresh cookie (the API
contract returns the refresh token in the response body and expects it in the request body, so the
backend would have to change) or memory only (every reload logs the user out). The risk is contained by:

* a strict CSP: `script-src 'self'`, no inline scripts, no third-party origins;
* markdown (AI output, template readmes) is sanitized with DOMPurify, and that component is the only
  place the app binds HTML;
* the backend rotates refresh tokens and revokes the whole token family when a rotated token is reused,
  and logout revokes the token.

## Monaco and the Content Security Policy

Monaco is not bundled: the AMD build is copied from `node_modules/monaco-editor/min/vs` to
`/assets/monaco/vs` and loaded on first use (manifest and JSON editors, handler code, generated files,
version diffs).
Its workers are created from `blob:` URLs and it injects `<style>` elements, so the policy in
`nginx/security-headers.conf` is:

```
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;
font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; manifest-src 'self';
object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

`index.html` contains no inline script (`theme-init.js` is a file) and critical CSS inlining is off,
so `script-src` needs no hashes or nonces. The e2e suite serves the build with this exact header and
fails on any CSP violation, including a test that Monaco starts its workers.

## Theming, responsiveness and accessibility

Dark is the default; the light theme and "system" are in Settings → Appearance and the top bar, stored
in `localStorage` (`mcpforge.theme`) and applied before first paint by `public/theme-init.js`. Colours are
CSS variables in `src/styles.css`, mapped to Tailwind tokens.

Below the `lg` breakpoint the sidebar becomes a focus-trapped drawer; tables switch to cards on small
screens. Interactive elements are native buttons, links and form controls with labels, dialogs come
from the CDK (focus trap and restore, Escape), toasts and field errors are announced to screen readers
and every page has exactly one `h1`.

## Tests

**Unit tests** (`npm test`, Vitest in jsdom through the Angular unit-test builder) cover the HTTP
layer (auth refresh and retry, error mapping, request shapes of the API services), the JSON Schema
validator, the parameter builder and schema forms, manifest validation and text helpers, tool drafts,
deployment rules, the URI-template expansion used by the Playground, settings logic, core services and
shared UI components.

**End-to-end tests** (`npm run e2e`, Playwright, Chromium) run against the production build served by
`e2e/support/serve-dist.mjs`, which mirrors the nginx SPA fallback and security headers. The Management
API is mocked in the browser with `page.route` by `e2e/support/mock-api.ts`, a small stateful
implementation of the contract seeded from the bike-manager example (`e2e/fixtures/bike-manager.ts`,
typed with the app's DTOs). Every test fails on unmocked API calls, uncaught errors, console errors and
CSP violations.

| Spec | Covers |
| --- | --- |
| `auth-dashboard` | redirect to login, failed and successful sign-in, dashboard KPIs, session restore |
| `projects` | empty state, six-step wizard with validation, request body, redirect to the builder |
| `ai-builder` | generate a draft, review rationale/lint/approval flags, create the project; 429 handling |
| `tool-editor` | add String, Enum and Date parameters to a new tool and save it |
| `resources` | type the variables of a resource URI template and save it |
| `playground` | connect to a running server, call tools with and without arguments, trace, disconnect |
| `deployments` | the create dialog offers approved versions only, then deploys |
| `navigation.mobile`, `layout.mobile` | navigation drawer on a phone, no horizontal overflow on key screens |
| `routes` | every route renders its heading and title without unmocked calls or errors |
| `csp` | Monaco runs under the production CSP with `blob:` workers |

Browsers: `npx playwright install chromium` if Playwright reports a missing executable.
Set `E2E_PORT` to change the static server port (default 4320).

## Docker image

```bash
docker build -t mcpforge-frontend .
docker run --rm -p 8080:8080 -e BACKEND_URL=http://host.docker.internal:8090 mcpforge-frontend
```

* Multi-stage: `node:22-alpine` builds, `nginxinc/nginx-unprivileged` (runs as uid 101, port 8080) serves.
  Override the bases with `--build-arg NODE_IMAGE=… --build-arg NGINX_IMAGE=…`.
* `BACKEND_URL` (default `http://backend:8090`) is where `/api/` is proxied; it is substituted into
  `nginx/default.conf.template` at container start, and its host must resolve when nginx starts.
* SPA fallback to `index.html`; content-hashed bundles and fonts are cached for a year (`immutable`),
  Monaco assets for a day, `index.html` and other unhashed files revalidate on every load; a missing
  hashed file is a `404`, never the SPA shell. gzip is on.
* Security headers on every static response: the CSP above, `X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`. Add HSTS at the TLS terminator.
* `GET /healthz` answers `ok` and backs the image's `HEALTHCHECK`.
* The entrypoint renders the template into `/etc/nginx/conf.d`; with a read-only root filesystem, mount
  a writable volume there.

## Configuration

Build-time settings live in `src/environments/environment*.ts`:

| Key | Default | Use |
| --- | --- | --- |
| `apiBaseUrl` | `/api/v1` | Prefix of every API call |
| `grafanaUrl` | `http://localhost:3301` | "Open in Grafana" links in Monitoring |
| `prometheusUrl` | `http://localhost:9090` | "Open in Prometheus" links in Monitoring |
| `monacoBaseUrl` | `assets/monaco/vs` | Where the Monaco AMD build is served |
