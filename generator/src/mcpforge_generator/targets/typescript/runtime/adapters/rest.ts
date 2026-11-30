import { Adapter, AdapterError } from "./base.js";
import { renderString, extractPath, toJsonable } from "../jsonutil.js";

export class RestClient extends Adapter {
  kind = "rest";
  private baseUrlEnv: string;
  private baseUrl: string;
  private auth: Record<string, any>;
  private headers: Record<string, string>;
  private timeoutMs: number;
  private maxRetries: number;

  constructor(id: string, name: string, options: Record<string, any>) {
    super(id, name);
    this.baseUrlEnv = options.baseUrlEnv ?? "";
    this.baseUrl = options.baseUrl ?? "";
    this.auth = options.auth ?? { type: "none" };
    this.headers = options.headers ?? {};
    this.timeoutMs = (options.timeoutSeconds ?? 30) * 1000;
    this.maxRetries = options.maxRetries ?? 2;
  }

  private resolveBaseUrl(): string {
    return (this.baseUrlEnv ? process.env[this.baseUrlEnv] : null) ?? this.baseUrl;
  }

  private authHeaders(): Record<string, string> {
    const out: Record<string, string> = {};
    const a = this.auth;
    if (a.type === "bearer") {
      const token = a.tokenEnv ? process.env[a.tokenEnv] : null;
      if (token) out["Authorization"] = `${a.scheme || "Bearer"} ${token}`;
      else if (!a.optional) throw this.error(`Missing ${a.tokenEnv}`);
    } else if (a.type === "api_key_header") {
      const key = a.apiKeyEnv ? process.env[a.apiKeyEnv] : null;
      if (key) out[a.headerName || "X-API-Key"] = key;
      else if (!a.optional) throw this.error(`Missing ${a.apiKeyEnv}`);
    } else if (a.type === "basic") {
      const user = a.usernameEnv ? process.env[a.usernameEnv] : "";
      const pass = a.passwordEnv ? process.env[a.passwordEnv] : "";
      if (user || pass) out["Authorization"] = `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
      else if (!a.optional) throw this.error("Missing basic auth credentials");
    }
    return out;
  }

  async request(args: Record<string, unknown>, req: Record<string, any>): Promise<unknown> {
    const base = this.resolveBaseUrl();
    const path = String(renderString(req.path, args) ?? req.path);
    const url = new URL(path, base);
    if (req.query) {
      for (const [k, v] of Object.entries(req.query as Record<string, string>)) {
        const val = renderString(v, args);
        if (val != null) url.searchParams.set(k, String(val));
      }
    }
    const headers: Record<string, string> = { ...this.headers, ...this.authHeaders() };
    if (req.headers) {
      for (const [k, v] of Object.entries(req.headers as Record<string, string>)) {
        const val = renderString(v, args);
        if (val != null) headers[k] = String(val);
      }
    }
    const init: RequestInit = { method: req.method, headers, signal: AbortSignal.timeout(this.timeoutMs) };
    if (req.body !== undefined && req.method !== "GET") {
      const body = typeof req.body === "string" ? renderString(req.body, args) : toJsonable(req.body);
      init.body = JSON.stringify(body);
      headers["Content-Type"] = headers["Content-Type"] ?? "application/json";
    }
    const response = await fetch(url.toString(), init);
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw this.error(`HTTP ${response.status}: ${text.slice(0, 500)}`, { status: response.status });
    }
    const result = await response.json();
    return req.response_path ? extractPath(result, req.response_path) : result;
  }
}
