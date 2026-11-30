export interface Principal {
  subject: string;
  scopes: string[];
  authenticated: boolean;
}

const ANONYMOUS: Principal = { subject: "anonymous", scopes: [], authenticated: false };
let _mode: "local" | "http" = "local";
let _localScopes: string[] = [];

export function useLocalMode(scopes?: string[]): void { _mode = "local"; _localScopes = scopes ?? []; }
export function useHttpMode(): void { _mode = "http"; }

export function currentPrincipal(): Principal {
  if (_mode === "local") return { subject: "local", scopes: _localScopes, authenticated: true };
  const key = process.env.MCP_API_KEYS;
  if (!key) return ANONYMOUS;
  return { subject: "api-key", scopes: [], authenticated: true };
}
