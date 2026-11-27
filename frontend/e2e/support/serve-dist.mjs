#!/usr/bin/env node
// Serves the production build for the Playwright suite the way nginx/default.conf.template does:
// SPA fallback and the same security headers (read from nginx/security-headers.conf), so the
// tests run under the production CSP. The API is mocked in the browser with page.route; any
// request that still reaches /api here gets a 501 problem.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '../../dist/mcpforge-frontend/browser');
const port = Number(process.env.PORT ?? 4320);

if (!existsSync(join(root, 'index.html'))) {
  console.error(`[serve-dist] ${root}/index.html not found. Run \`npm run build\` first.`);
  process.exit(1);
}

const securityHeaders = Object.fromEntries(
  [...readFileSync(resolve(here, '../../nginx/security-headers.conf'), 'utf8').matchAll(/^add_header\s+(\S+)\s+"([^"]*)"/gm)].map((m) => [m[1], m[2]]),
);
if (!securityHeaders['Content-Security-Policy']) {
  console.error('[serve-dist] No Content-Security-Policy found in nginx/security-headers.conf.');
  process.exit(1);
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};
const HASHED = /^\/(?:media\/)?[^/]+-[a-z0-9_-]{8}\.(?:js|mjs|css|woff2?|ttf)$/i;

function fileFor(pathname) {
  const candidate = resolve(root, `.${pathname}`);
  if (candidate !== root && !candidate.startsWith(root + sep)) return null;
  try {
    const stat = statSync(candidate);
    if (stat.isFile()) return candidate;
    if (stat.isDirectory() && existsSync(join(candidate, 'index.html'))) return join(candidate, 'index.html');
  } catch {
    // not found
  }
  return null;
}

createServer((req, res) => {
  const { pathname } = new URL(req.url ?? '/', 'http://localhost');
  if (pathname.startsWith('/api/')) {
    res.writeHead(501, { 'content-type': 'application/problem+json' });
    res.end(JSON.stringify({ type: 'about:blank', title: 'Not mocked', status: 501, code: 'not_mocked', detail: `${req.method} ${pathname} reached the static e2e server.` }));
    return;
  }
  let file = fileFor(decodeURIComponent(pathname));
  if (!file && (HASHED.test(pathname) || pathname.startsWith('/assets/'))) {
    res.writeHead(404, { ...securityHeaders, 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  file ??= join(root, 'index.html');
  res.writeHead(200, {
    ...securityHeaders,
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-cache',
  });
  createReadStream(file).pipe(res);
}).listen(port, '127.0.0.1', () => console.log(`[serve-dist] serving ${root} on http://127.0.0.1:${port}`));
