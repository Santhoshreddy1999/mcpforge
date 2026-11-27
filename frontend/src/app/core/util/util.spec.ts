import { bumpPatch } from '../../features/builder/versions/generate-dialog';
import { defaultFile, editorLanguageFor, flattenTree } from '../../features/builder/code/file-tree';
import { filenameFromDisposition } from './download';
import { integrationEnv } from './env-names';
import { environmentNames } from './environments';
import {
  formatBytes,
  formatDuration,
  formatPercent,
  formatRelative,
  formatUptime,
  pluralize,
  shortHash,
  slugify,
  toIdentifier,
} from './format';
import { hasOrgRole, projectCapabilities, roleLabel } from './roles';

describe('formatting', () => {
  const now = Date.parse('2026-11-27T12:00:00Z');

  it('formats relative times', () => {
    expect(formatRelative('2026-11-27T11:59:30Z', now)).toBe('just now');
    expect(formatRelative('2026-11-27T11:55:00Z', now)).toBe('5 minutes ago');
    expect(formatRelative('2026-11-26T12:00:00Z', now)).toBe('yesterday');
    expect(formatRelative(null, now)).toBe('—');
  });

  it('formats sizes, durations, uptime and percentages', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(50 * 1024 * 1024)).toBe('50 MB');
    expect(formatDuration(0.4)).toBe('<1 ms');
    expect(formatDuration(184)).toBe('184 ms');
    expect(formatDuration(2345)).toBe('2.35 s');
    expect(formatDuration(125_000)).toBe('2m 5s');
    expect(formatUptime(93_784)).toBe('1d 2h');
    expect(formatUptime(42)).toBe('42s');
    expect(formatPercent(0.0234)).toBe('2.3%');
    expect(formatPercent(0.25)).toBe('25%');
    expect(formatPercent(0.0004)).toBe('<0.1%');
    expect(formatPercent(null)).toBe('—');
  });

  it('builds slugs, identifiers and short hashes', () => {
    expect(slugify('  Bike Manager — Café Édition! ')).toBe('bike-manager-cafe-edition');
    expect(toIdentifier('Fuel Records 2026')).toMatch(/^[a-z][a-z0-9_]*$/);
    expect(shortHash('sha256:0123456789abcdef')).toBe('0123456789');
    expect(pluralize(1, 'tool')).toBe('1 tool');
    expect(pluralize(1200, 'tool')).toBe('1,200 tools');
  });
});

describe('roles', () => {
  it('derives project capabilities from the role hierarchy', () => {
    expect(projectCapabilities('VIEWER')).toEqual({
      role: 'VIEWER',
      canOperate: false,
      canEdit: false,
      isAdmin: false,
    });
    expect(projectCapabilities('OPERATOR')).toMatchObject({ canOperate: true, canEdit: false });
    expect(projectCapabilities('EDITOR')).toMatchObject({
      canOperate: true,
      canEdit: true,
      isAdmin: false,
    });
    expect(projectCapabilities('ADMIN')).toMatchObject({ isAdmin: true });
    expect(projectCapabilities(null)).toMatchObject({ role: null, canOperate: false });
  });

  it('compares organization roles', () => {
    expect(hasOrgRole('OWNER', 'ADMIN')).toBe(true);
    expect(hasOrgRole('DEVELOPER', 'ADMIN')).toBe(false);
    expect(hasOrgRole(undefined, 'VIEWER')).toBe(false);
    expect(roleLabel('OPERATOR')).toBe('Operator');
  });
});

describe('downloads', () => {
  it('reads file names from Content-Disposition', () => {
    expect(filenameFromDisposition('attachment; filename="bike-manager-0.1.2.zip"', 'x.zip')).toBe(
      'bike-manager-0.1.2.zip',
    );
    expect(
      filenameFromDisposition("attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.zip", 'x.zip'),
    ).toBe('résumé.zip');
    expect(filenameFromDisposition(null, 'fallback.zip')).toBe('fallback.zip');
  });
});

describe('environment variables derived from integrations', () => {
  it('matches the generator naming for REST and SQL integrations', () => {
    expect(
      integrationEnv({
        id: 'bikes_api',
        name: 'Bikes API',
        type: 'rest',
        baseUrl: 'https://bikes.example.com',
        auth: { type: 'bearer' },
      }).map((v) => v.name),
    ).toEqual(['BIKES_API_BASE_URL', 'BIKES_API_TOKEN']);
    const [dsn] = integrationEnv({ id: 'bikes_db', name: 'Bike database', type: 'postgres' });
    expect(dsn).toMatchObject({ name: 'BIKES_DB_DSN', required: true, secret: true });
    expect(dsn.description).toContain('read-only');
  });

  it('does not require credentials that are optional', () => {
    const vars = integrationEnv({
      id: 'github',
      name: 'GitHub',
      type: 'rest',
      auth: { type: 'oauth2_client_credentials', optional: true },
    });
    expect(vars.map((v) => [v.name, v.required])).toEqual([
      ['GITHUB_BASE_URL', false],
      ['GITHUB_CLIENT_ID', false],
      ['GITHUB_CLIENT_SECRET', false],
      ['GITHUB_TOKEN_URL', false],
    ]);
  });
});

describe('environments', () => {
  it('always offers development first and keeps custom names', () => {
    const names = environmentNames([
      { name: 'staging' },
      { name: 'development' },
      { name: 'production' },
    ]);
    expect(names[0]).toBe('development');
    expect(names).toEqual(expect.arrayContaining(['staging', 'production']));
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('versions', () => {
  it('suggests the next patch version', () => {
    expect(bumpPatch('0.1.9')).toBe('0.1.10');
    expect(bumpPatch('2.0.0-rc.1')).toBe('2.0.1');
    expect(bumpPatch(null)).toBe('0.1.0');
  });
});

describe('generated file tree', () => {
  const files = [
    { path: 'src/bike_manager/server.py', size: 4000 },
    { path: 'README.md', size: 1200 },
    { path: 'src/bike_manager/tools/fuel.py', size: 900 },
    { path: 'Dockerfile', size: 300 },
    { path: 'deploy/k8s/base/deployment.yaml', size: 700 },
  ];

  it('lists folders first with sizes and depth', () => {
    const tree = flattenTree(files);
    expect(
      tree.map((n) => `${'  '.repeat(n.depth)}${n.name}${n.kind === 'dir' ? '/' : ''}`),
    ).toEqual([
      'deploy/',
      '  k8s/',
      '    base/',
      '      deployment.yaml',
      'src/',
      '  bike_manager/',
      '    tools/',
      '      fuel.py',
      '    server.py',
      'Dockerfile',
      'README.md',
    ]);
    expect(tree.find((n) => n.path === 'src')?.size).toBe(4900);
  });

  it('hides collapsed folders and picks a sensible first file', () => {
    expect(flattenTree(files, new Set(['src'])).some((n) => n.path.startsWith('src/'))).toBe(false);
    expect(defaultFile(files)).toBe('README.md');
    expect(editorLanguageFor({ path: 'pyproject.toml', size: 1 })).toBe('ini');
    expect(editorLanguageFor({ path: 'src/server.py', size: 1 })).toBe('python');
  });
});
