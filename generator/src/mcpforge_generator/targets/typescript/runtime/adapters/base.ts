export class AdapterError extends Error {
  integration?: string;
  status?: number;
  code: string;
  constructor(message: string, opts?: { integration?: string; status?: number; code?: string }) {
    super(message);
    this.name = "AdapterError";
    this.integration = opts?.integration;
    this.status = opts?.status;
    this.code = opts?.code ?? "integration_error";
  }
}

export abstract class Adapter {
  kind = "adapter";
  id: string;
  name: string;
  constructor(integrationId: string, name: string) { this.id = integrationId; this.name = name; }
  async check(): Promise<Record<string, unknown>> { return { ok: true, detail: "configured" }; }
  async close(): Promise<void> {}
  error(message: string, opts?: { status?: number; code?: string }): AdapterError {
    return new AdapterError(message, { integration: this.id, ...opts });
  }
}
