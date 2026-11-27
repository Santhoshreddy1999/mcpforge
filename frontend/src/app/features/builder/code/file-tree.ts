import type { EditorLanguage } from '../../../shared/editor/code-editor';

export interface FileLike {
  path: string;
  size: number;
  language?: string;
}

export interface TreeNode {
  name: string;
  path: string;
  kind: 'dir' | 'file';
  depth: number;
  size: number;
  file?: FileLike;
}

interface Dir {
  dirs: Map<string, Dir>;
  files: FileLike[];
}

/**
 * Flattens file paths into a depth-annotated, folders-first tree for rendering as a list.
 * Folders listed in `collapsed` hide their descendants.
 */
export function flattenTree(
  files: readonly FileLike[],
  collapsed: ReadonlySet<string> = new Set(),
): TreeNode[] {
  const root: Dir = { dirs: new Map(), files: [] };
  for (const file of files) {
    const parts = file.path.split('/').filter(Boolean);
    let dir = root;
    for (const part of parts.slice(0, -1)) {
      let next = dir.dirs.get(part);
      if (!next) {
        next = { dirs: new Map(), files: [] };
        dir.dirs.set(part, next);
      }
      dir = next;
    }
    dir.files.push(file);
  }

  const out: TreeNode[] = [];
  const walk = (dir: Dir, prefix: string, depth: number): number => {
    let total = 0;
    for (const name of [...dir.dirs.keys()].sort((a, b) => a.localeCompare(b))) {
      const path = prefix ? `${prefix}/${name}` : name;
      const node: TreeNode = { name, path, kind: 'dir', depth, size: 0 };
      out.push(node);
      const mark = out.length;
      node.size = walk(dir.dirs.get(name)!, path, depth + 1);
      if (collapsed.has(path)) out.length = mark;
      total += node.size;
    }
    for (const file of [...dir.files].sort((a, b) => a.path.localeCompare(b.path))) {
      out.push({
        name: file.path.split('/').pop() ?? file.path,
        path: file.path,
        kind: 'file',
        depth,
        size: file.size,
        file,
      });
      total += file.size;
    }
    return total;
  };
  walk(root, '', 0);
  return out;
}

const PREFERRED = [
  'README.md',
  'src/server.py',
  'src/index.ts',
  'server.py',
  'src/main.py',
  'pyproject.toml',
  'package.json',
];

/** The file to open first: the README or the server entry point. */
export function defaultFile(files: readonly FileLike[]): string | null {
  for (const candidate of PREFERRED) {
    const match = files.find((f) => f.path === candidate || f.path.endsWith(`/${candidate}`));
    if (match) return match.path;
  }
  return files[0]?.path ?? null;
}

const EXTENSIONS: Record<string, EditorLanguage> = {
  py: 'python',
  ts: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  json: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  md: 'markdown',
  sql: 'sql',
  sh: 'shell',
  toml: 'ini',
  ini: 'ini',
  env: 'ini',
};

/** Monaco language for a generated file, from the generator's hint or the file name. */
export function editorLanguageFor(file: FileLike): EditorLanguage {
  switch (file.language) {
    case 'python':
    case 'typescript':
    case 'javascript':
    case 'json':
    case 'yaml':
    case 'markdown':
    case 'sql':
    case 'shell':
    case 'dockerfile':
    case 'ini':
      return file.language;
    case 'toml':
    case 'dotenv':
      return 'ini';
  }
  const name = file.path.split('/').pop() ?? '';
  if (name === 'Dockerfile') return 'dockerfile';
  if (name.startsWith('.env')) return 'ini';
  return EXTENSIONS[name.split('.').pop() ?? ''] ?? 'plaintext';
}
