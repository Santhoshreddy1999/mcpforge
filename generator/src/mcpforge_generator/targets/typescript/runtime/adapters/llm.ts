import { Adapter, AdapterError } from "./base.js";

export class LlmClient extends Adapter {
  kind = "llm";
  private provider: string;
  private model: string;
  private modelEnv: string;
  private apiKeyEnv: string;
  private baseUrl: string | null;
  private baseUrlEnv: string;
  private timeoutMs: number;

  constructor(id: string, name: string, options: Record<string, any>) {
    super(id, name);
    this.provider = options.provider ?? "openai";
    this.model = options.model ?? "gpt-4o";
    this.modelEnv = options.modelEnv ?? "";
    this.apiKeyEnv = options.apiKeyEnv ?? "";
    this.baseUrl = options.baseUrl ?? null;
    this.baseUrlEnv = options.baseUrlEnv ?? "";
    this.timeoutMs = (options.timeoutSeconds ?? 60) * 1000;
  }

  private resolveModel(): string {
    return (this.modelEnv ? process.env[this.modelEnv] : null) ?? this.model;
  }

  private resolveApiKey(): string {
    const key = this.apiKeyEnv ? process.env[this.apiKeyEnv] : null;
    if (!key) throw this.error(`Missing ${this.apiKeyEnv}`, { code: "missing_api_key" });
    return key;
  }

  async complete(opts: { prompt: string; system?: string; maxTokens: number; temperature: number; responseFormat: string }): Promise<unknown> {
    const model = this.resolveModel();
    const apiKey = this.resolveApiKey();
    const base = (this.baseUrlEnv ? process.env[this.baseUrlEnv] : null) ?? this.baseUrl;
    const messages: Array<{ role: string; content: string }> = [];
    if (opts.system) messages.push({ role: "system", content: opts.system });
    messages.push({ role: "user", content: opts.prompt });
    if (this.provider === "openai" || this.provider === "azure") {
      const url = (base ?? "https://api.openai.com") + "/v1/chat/completions";
      const body: Record<string, unknown> = { model, messages, max_tokens: opts.maxTokens, temperature: opts.temperature };
      if (opts.responseFormat === "json") body.response_format = { type: "json_object" };
      const response = await fetch(url, {
        method: "POST", headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body), signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) throw this.error(`LLM HTTP ${response.status}`, { status: response.status });
      const data = await response.json() as any;
      const text = data.choices?.[0]?.message?.content ?? "";
      return opts.responseFormat === "json" ? JSON.parse(text) : text;
    }
    throw this.error(`Unsupported LLM provider: ${this.provider}`);
  }
}
