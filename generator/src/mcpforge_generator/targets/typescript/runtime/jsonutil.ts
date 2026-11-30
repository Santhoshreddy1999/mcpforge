/**
 * JSON conversion, argument templating and built-in values used by tool handlers.
 */

const PLACEHOLDER = /\{(\$?[A-Za-z_][A-Za-z0-9_]*)\}/g;
const OPTIONAL_SEGMENT = /\{\?((?:[^{}]|\{\$?[A-Za-z_][A-Za-z0-9_]*\})*)\}/g;
const TEXT_PLACEHOLDER = /\{\{\s*(\$?[A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
const PATH_TOKEN = /([^.\[\]]+)|\[(\d+)\]/g;

export function toJsonable(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "boolean" || typeof value === "number" || typeof value === "string") return value;
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return value.toString("base64");
  if (Array.isArray(value)) return value.map(toJsonable);
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = toJsonable(v);
    return out;
  }
  return String(value);
}

export function clockValues(): Record<string, unknown> {
  const now = new Date();
  return { $now: now.toISOString(), $today: now.toISOString().slice(0, 10), $time: now.toISOString().slice(11, 19) };
}

export function normalizeArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) out[k] = toJsonable(v);
  return out;
}

function textValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  const plain = toJsonable(value);
  if (typeof plain === "object") return JSON.stringify(plain);
  return String(plain);
}

export function expandOptional(template: string, args: Record<string, unknown>): string {
  if (!template.includes("{?")) return template;
  return template.replace(OPTIONAL_SEGMENT, (_match, inner: string) => {
    const names: string[] = [];
    let m: RegExpExecArray | null;
    const re = /\{(\$?[A-Za-z_][A-Za-z0-9_]*)\}/g;
    while ((m = re.exec(inner)) !== null) names.push(m[1]);
    return names.every(n => args[n] !== null && args[n] !== undefined && args[n] !== "") ? inner : "";
  });
}

export function renderString(template: string, args: Record<string, unknown>): unknown {
  if (template.includes("{?")) {
    template = expandOptional(template, args);
    if (!template.trim()) return null;
  }
  const whole = template.match(/^\{(\$?[A-Za-z_][A-Za-z0-9_]*)\}$/);
  if (whole) return args[whole[1]] ?? null;
  return template.replace(PLACEHOLDER, (_m, name: string) => textValue(args[name]));
}

export function renderStructured(template: unknown, args: Record<string, unknown>, dropMissing = true): unknown {
  if (typeof template === "string") return renderString(template, args);
  if (Array.isArray(template)) {
    const items: unknown[] = [];
    for (const v of template) {
      const rendered = renderStructured(v, args, dropMissing);
      if (dropMissing && typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).length > 0 &&
        (rendered === null || (typeof rendered === "object" && Object.keys(rendered as object).length === 0))) continue;
      items.push(rendered);
    }
    if (dropMissing && template.length > 0 && items.length === 0) return null;
    return items;
  }
  if (typeof template === "object" && template !== null) {
    const obj = template as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      const rendered = renderStructured(value, args, dropMissing);
      if (dropMissing && rendered === null && typeof value === "string") continue;
      const newKey = renderString(String(key), args);
      if ((newKey === null || newKey === "") && dropMissing) continue;
      out[String(newKey)] = rendered;
    }
    return out;
  }
  return template;
}

export function renderText(template: string | null, args: Record<string, unknown>): string {
  if (!template) return "";
  return template.replace(TEXT_PLACEHOLDER, (_m, name: string) => textValue(args[name]));
}

export function extractPath(data: unknown, path: string | null): unknown {
  if (!path) return data;
  let current = data;
  let m: RegExpExecArray | null;
  const re = new RegExp(PATH_TOKEN.source, "g");
  while ((m = re.exec(path)) !== null) {
    const token = m[2] !== undefined ? m[2] : m[1];
    if (Array.isArray(current)) current = current[parseInt(token, 10)];
    else if (typeof current === "object" && current !== null) current = (current as Record<string, unknown>)[token];
    else throw new Error(`Cannot follow '${token}' in response path '${path}'`);
  }
  return current;
}

export function dumps(value: unknown): string { return JSON.stringify(toJsonable(value), null, 2); }
