import {
  Document,
  LineCounter,
  isMap,
  isPair,
  isScalar,
  isSeq,
  parseDocument,
  stringify,
} from 'yaml';
import type { Node as YamlNode } from 'yaml';

export type ManifestFormat = 'yaml' | 'json';
export type PathSegment = string | number;

export interface TextPosition {
  offset: number;
  line: number;
  column: number;
}

export interface ParseFailure {
  message: string;
  line: number;
  column: number;
}

export type ParseOutcome = { ok: true; value: unknown } | { ok: false; error: ParseFailure };

export function toText(value: unknown, format: ManifestFormat): string {
  if (format === 'json') return `${JSON.stringify(value, null, 2)}\n`;
  return stringify(value, { lineWidth: 0, aliasDuplicateObjects: false });
}

export function parseText(text: string, format: ManifestFormat): ParseOutcome {
  if (!text.trim())
    return { ok: false, error: { message: 'The document is empty.', line: 1, column: 1 } };
  if (format === 'json') {
    try {
      return { ok: true, value: JSON.parse(text) };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Invalid JSON';
      const position = /position (\d+)/.exec(message);
      const { line, column } = position
        ? offsetToLineColumn(text, Number(position[1]))
        : { line: 1, column: 1 };
      return { ok: false, error: { message: message.replace(/^JSON\.parse: /, ''), line, column } };
    }
  }
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter, prettyErrors: false, uniqueKeys: true });
  const first = doc.errors[0];
  if (first) {
    const pos = lineCounter.linePos(first.pos[0]);
    return {
      ok: false,
      error: { message: first.message.split('\n')[0], line: pos.line, column: pos.col },
    };
  }
  return { ok: true, value: doc.toJS({ maxAliasCount: 50 }) };
}

/** Converts a document between YAML and JSON, or returns null if it does not parse. */
export function convertText(text: string, from: ManifestFormat, to: ManifestFormat): string | null {
  if (from === to) return text;
  const parsed = parseText(text, from);
  return parsed.ok ? toText(parsed.value, to) : null;
}

/**
 * Parses linter paths (`tools[0].handler.statement`) and JSON pointers (`/tools/0/handler`)
 * into segments.
 */
export function parsePath(path: string): PathSegment[] {
  const trimmed = path.trim();
  if (!trimmed || trimmed === '$' || trimmed === '/') return [];
  if (trimmed.startsWith('/')) {
    return trimmed
      .slice(1)
      .split('/')
      .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'))
      .map((part) => (/^\d+$/.test(part) ? Number(part) : part));
  }
  const segments: PathSegment[] = [];
  const re = /([^.[\]]+)|\[(\d+)\]/g;
  let match: RegExpExecArray | null;
  const source = trimmed.replace(/^\$\.?/, '');
  while ((match = re.exec(source)) !== null) {
    if (match[1] !== undefined) segments.push(/^\d+$/.test(match[1]) ? Number(match[1]) : match[1]);
    else segments.push(Number(match[2]));
  }
  return segments;
}

/**
 * Finds the text range of the deepest node addressed by `segments` (falling back to the
 * closest existing ancestor). Works for YAML and JSON documents.
 */
export function locatePath(
  text: string,
  segments: PathSegment[],
): { start: TextPosition; end: TextPosition } | null {
  let doc: Document;
  try {
    doc = parseDocument(text, { prettyErrors: false });
  } catch {
    return null;
  }
  let node: unknown = doc.contents;
  let range: [number, number] | null = rangeOf(node);
  for (const segment of segments) {
    if (isMap(node)) {
      const pair = node.items.find(
        (item) => isPair(item) && isScalar(item.key) && String(item.key.value) === String(segment),
      );
      if (!pair) break;
      range = rangeOf(pair.key) ?? range;
      node = pair.value;
    } else if (isSeq(node) && typeof segment === 'number') {
      const item = node.items[segment];
      if (item === undefined) break;
      node = item;
      range = rangeOf(item) ?? range;
    } else {
      break;
    }
  }
  if (!range) return null;
  return { start: offsetToPosition(text, range[0]), end: offsetToPosition(text, range[1]) };
}

function rangeOf(node: unknown): [number, number] | null {
  const range = (node as YamlNode | null | undefined)?.range;
  return range ? [range[0], range[1]] : null;
}

export function offsetToLineColumn(text: string, offset: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lastBreak = -1;
  for (let i = 0; i < clamped; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lastBreak = i;
    }
  }
  return { line, column: clamped - lastBreak };
}

function offsetToPosition(text: string, offset: number): TextPosition {
  const { line, column } = offsetToLineColumn(text, offset);
  return { offset, line, column };
}
