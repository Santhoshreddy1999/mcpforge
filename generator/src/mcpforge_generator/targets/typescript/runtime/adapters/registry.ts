import { Adapter } from "./base.js";

type Factory = (overrides?: Record<string, any>) => Adapter;

export class Registry {
  private factories: Record<string, Factory>;
  private instances: Record<string, Adapter> = {};
  private overrides: Record<string, Record<string, any>> = {};

  constructor(factories: Record<string, Factory>) { this.factories = factories; }

  get(id: string): Adapter {
    if (!this.instances[id]) {
      const factory = this.factories[id];
      if (!factory) throw new Error(`Unknown integration: ${id}`);
      this.instances[id] = factory(this.overrides[id]);
    }
    return this.instances[id];
  }

  override(id: string, overrides: Record<string, any>): void {
    this.overrides[id] = overrides;
    delete this.instances[id];
  }

  async check(): Promise<Record<string, Record<string, unknown>>> {
    const results: Record<string, Record<string, unknown>> = {};
    for (const id of Object.keys(this.factories)) {
      try { results[id] = await this.get(id).check(); }
      catch (err) { results[id] = { ok: false, detail: String(err) }; }
    }
    return results;
  }

  async close(): Promise<void> {
    for (const adapter of Object.values(this.instances)) await adapter.close();
    this.instances = {};
  }
}
