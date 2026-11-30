import * as fs from "node:fs";
import * as config from "./config.js";

export interface Settings {
  transport: string;
  host: string;
  port: number;
  path: string;
  logLevel: string;
  logFormat: string;
}

let _settings: Settings | null = null;

export function getSettings(): Settings {
  if (!_settings) _settings = buildSettings();
  return _settings;
}

export function resetSettings(): void { _settings = null; }

function buildSettings(): Settings {
  return {
    transport: process.env.MCP_TRANSPORT || config.DEFAULT_TRANSPORT,
    host: process.env.MCP_HOST || config.HTTP_HOST,
    port: parseInt(process.env.MCP_PORT || String(config.HTTP_PORT), 10),
    path: process.env.MCP_PATH || config.HTTP_PATH,
    logLevel: process.env.LOG_LEVEL || config.LOG_LEVEL,
    logFormat: process.env.LOG_FORMAT || config.LOG_FORMAT,
  };
}

export function loadEnvFile(path: string): void {
  if (!fs.existsSync(path)) return;
  const content = fs.readFileSync(path, "utf-8");
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
      val = val.slice(1, -1);
    if (!(key in process.env)) process.env[key] = val;
  }
  resetSettings();
}
