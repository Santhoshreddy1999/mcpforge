import { Adapter, AdapterError } from "./base.js";
import { renderString, toJsonable } from "../jsonutil.js";

export class RedisStore extends Adapter {
  kind = "redis";
  private urlEnv: string;
  private keyPrefix: string;
  private readOnly: boolean;
  private client: any = null;

  constructor(id: string, name: string, options: Record<string, any>) {
    super(id, name);
    this.urlEnv = options.urlEnv ?? `${id.toUpperCase()}_URL`;
    this.keyPrefix = options.keyPrefix ?? "";
    this.readOnly = options.readOnly ?? false;
  }

  private async getClient(): Promise<any> {
    if (this.client) return this.client;
    const Redis = (await import("ioredis")).default;
    const url = process.env[this.urlEnv];
    if (!url) throw this.error(`Missing ${this.urlEnv}`, { code: "missing_url" });
    this.client = new Redis(url);
    return this.client;
  }

  private resolveKey(template: string, args: Record<string, unknown>): string {
    return this.keyPrefix + String(renderString(template, args) ?? template);
  }

  async run(command: string, args: Record<string, unknown>, opts: Record<string, any>): Promise<unknown> {
    const client = await this.getClient();
    const key = this.resolveKey(opts.key, args);
    switch (command) {
      case "get": return await client.get(key);
      case "set": {
        const val = String(renderString(opts.value, args) ?? "");
        if (opts.ttl_seconds) await client.setex(key, opts.ttl_seconds, val);
        else await client.set(key, val);
        return { ok: true };
      }
      case "del": return { deleted: await client.del(key) };
      case "hget": return await client.hget(key, String(renderString(opts.field, args)));
      case "hset": {
        const field = String(renderString(opts.field, args));
        const val = String(renderString(opts.value, args) ?? "");
        await client.hset(key, field, val);
        return { ok: true };
      }
      case "hdel": {
        const field = String(renderString(opts.field, args));
        return { deleted: await client.hdel(key, field) };
      }
      case "hgetall": return toJsonable(await client.hgetall(key));
      case "lpush": {
        const val = String(renderString(opts.value, args) ?? "");
        return { length: await client.lpush(key, val) };
      }
      case "rpush": {
        const val = String(renderString(opts.value, args) ?? "");
        return { length: await client.rpush(key, val) };
      }
      case "lrange": return await client.lrange(key, opts.start ?? 0, opts.stop ?? -1);
      case "scan": {
        const pattern = key + "*";
        const result: string[] = [];
        let cursor = "0";
        do {
          const [next, keys] = await client.scan(cursor, "MATCH", pattern, "COUNT", opts.count ?? 100);
          cursor = next;
          result.push(...keys);
        } while (cursor !== "0");
        return result;
      }
      default: throw this.error(`Unsupported command: ${command}`);
    }
  }

  async check(): Promise<Record<string, unknown>> {
    try { const c = await this.getClient(); await c.ping(); return { ok: true }; }
    catch (err) { return { ok: false, detail: String(err) }; }
  }

  async close(): Promise<void> { if (this.client) { this.client.disconnect(); this.client = null; } }
}
