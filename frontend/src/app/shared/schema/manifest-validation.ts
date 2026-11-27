import type { LintIssue } from '../../core/models/api';
import type { Manifest } from '../../core/models/manifest';
import {
  locatePath,
  parsePath,
  parseText,
  type ManifestFormat,
  type ParseFailure,
} from '../../core/util/manifest-text';
import type { EditorMarker } from '../editor/code-editor';
import schemaDocument from './mcpforge-manifest.schema.json';
import { formatPath, validateSchema, type JsonSchema, type SchemaPath } from './validator';

/** The canonical manifest schema, vendored from `shared/schemas` by `npm run sync:schema`. */
export const MANIFEST_SCHEMA = schemaDocument as unknown as JsonSchema;

/** Validates one tool input/output schema against the manifest's `SchemaNode` subset. */
export const SCHEMA_NODE_SCHEMA: JsonSchema = {
  $ref: '#/$defs/SchemaNode',
  $defs: (schemaDocument as unknown as { $defs: Record<string, JsonSchema> }).$defs,
};

export function validateSchemaNode(value: unknown): ManifestProblem[] {
  return validateSchema(SCHEMA_NODE_SCHEMA, value).map((error) => ({
    path: formatPath(error.path) || '(root)',
    segments: error.path,
    message: error.message,
  }));
}

export interface ManifestProblem {
  path: string;
  segments: SchemaPath;
  message: string;
}

export interface ManifestCheck {
  manifest: Manifest | null;
  parseError: ParseFailure | null;
  problems: ManifestProblem[];
}

export function validateManifest(value: unknown): ManifestProblem[] {
  return validateSchema(MANIFEST_SCHEMA, value).map((error) => ({
    path: formatPath(error.path) || '(root)',
    segments: error.path,
    message: error.message,
  }));
}

/** Parses editor text and validates it against the manifest schema. */
export function checkManifestText(text: string, format: ManifestFormat): ManifestCheck {
  const parsed = parseText(text, format);
  if (!parsed.ok) return { manifest: null, parseError: parsed.error, problems: [] };
  const problems = validateManifest(parsed.value);
  return { manifest: parsed.value as Manifest, parseError: null, problems };
}

/** Editor markers for a parse error, schema problems and (optionally) backend lint issues. */
export function manifestMarkers(
  text: string,
  check: ManifestCheck,
  lint: LintIssue[] = [],
): EditorMarker[] {
  if (check.parseError) {
    const { line, column, message } = check.parseError;
    return [{ message, severity: 'error', startLine: line, startColumn: column, source: 'parser' }];
  }
  const markers: EditorMarker[] = [];
  for (const problem of check.problems.slice(0, 100)) {
    const range = locatePath(text, problem.segments);
    markers.push({
      message: `${problem.message} (${problem.path})`,
      severity: 'error',
      startLine: range?.start.line ?? 1,
      startColumn: range?.start.column ?? 1,
      endLine: range?.end.line,
      endColumn: range?.end.column,
      source: 'schema',
    });
  }
  for (const issue of lint) {
    const range = issue.path ? locatePath(text, parsePath(issue.path)) : null;
    markers.push({
      message: `${issue.message}${issue.hint ? ` — ${issue.hint}` : ''} [${issue.code}]`,
      severity: issue.severity,
      startLine: range?.start.line ?? 1,
      startColumn: range?.start.column ?? 1,
      endLine: range?.end.line,
      endColumn: range?.end.column,
      source: 'lint',
    });
  }
  return markers;
}
