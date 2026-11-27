#!/usr/bin/env node
// Copies the canonical manifest JSON Schema from the monorepo (shared/schemas) into the
// frontend source tree so the app — and Docker builds whose context is only `frontend/` —
// can bundle it. Exits quietly when the monorepo copy is not available.
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(here, '../../shared/schemas/mcpforge-manifest.schema.json');
const target = resolve(here, '../src/app/shared/schema/mcpforge-manifest.schema.json');
const check = process.argv.includes('--check');

if (!existsSync(source)) {
  console.log('[sync-schema] shared/schemas not found, keeping the vendored copy.');
  process.exit(0);
}

const same = existsSync(target) && readFileSync(source, 'utf8') === readFileSync(target, 'utf8');
if (same) {
  console.log('[sync-schema] manifest schema is up to date.');
} else if (check) {
  console.error('[sync-schema] vendored manifest schema is out of date. Run `npm run sync:schema`.');
  process.exit(1);
} else {
  copyFileSync(source, target);
  console.log('[sync-schema] updated src/app/shared/schema/mcpforge-manifest.schema.json');
}
