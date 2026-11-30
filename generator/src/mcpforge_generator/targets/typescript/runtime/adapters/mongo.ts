import { Adapter, AdapterError } from "./base.js";
import { renderStructured, toJsonable } from "../jsonutil.js";

export class MongoDatabase extends Adapter {
  kind = "mongo";
  private uriEnv: string;
  private database: string;
  private readOnly: boolean;
  private client: any = null;

  constructor(id: string, name: string, options: Record<string, any>) {
    super(id, name);
    this.uriEnv = options.uriEnv ?? `${id.toUpperCase()}_URI`;
    this.database = options.database ?? id;
    this.readOnly = options.readOnly ?? false;
  }

  private async getDb(): Promise<any> {
    if (this.client) return this.client.db(this.database);
    const { MongoClient } = await import("mongodb");
    const uri = process.env[this.uriEnv];
    if (!uri) throw this.error(`Missing ${this.uriEnv}`, { code: "missing_uri" });
    this.client = new MongoClient(uri);
    await this.client.connect();
    return this.client.db(this.database);
  }

  async run(collection: string, operation: string, args: Record<string, unknown>, query: Record<string, any>, requireMatch = false): Promise<unknown> {
    const db = await this.getDb();
    const coll = db.collection(collection);
    const filter = query.filter ? renderStructured(query.filter, args) : {};
    switch (operation) {
      case "find": {
        let cursor = coll.find(filter);
        if (query.projection) cursor = cursor.project(query.projection);
        if (query.sort) cursor = cursor.sort(query.sort);
        if (query.limit) cursor = cursor.limit(query.limit);
        return (await cursor.toArray()).map(toJsonable);
      }
      case "find_one": {
        const doc = await coll.findOne(filter, query.projection ? { projection: query.projection } : {});
        return doc ? toJsonable(doc) : null;
      }
      case "insert_one": {
        const document = renderStructured(query.document, args);
        const result = await coll.insertOne(document);
        return { insertedId: String(result.insertedId) };
      }
      case "update_one": {
        const update = renderStructured(query.update, args);
        const result = await coll.updateOne(filter, update);
        if (requireMatch && result.matchedCount === 0) throw this.error("No documents matched.", { code: "no_match" });
        return { matchedCount: result.matchedCount, modifiedCount: result.modifiedCount };
      }
      case "delete_one": {
        const result = await coll.deleteOne(filter);
        if (requireMatch && result.deletedCount === 0) throw this.error("No documents matched.", { code: "no_match" });
        return { deletedCount: result.deletedCount };
      }
      case "count": {
        const count = await coll.countDocuments(filter);
        return { count };
      }
      case "aggregate": {
        const pipeline = query.pipeline ? (query.pipeline as unknown[]).map(s => renderStructured(s, args)) : [];
        return (await coll.aggregate(pipeline).toArray()).map(toJsonable);
      }
      default: throw this.error(`Unsupported operation: ${operation}`);
    }
  }

  async check(): Promise<Record<string, unknown>> {
    try { const db = await this.getDb(); await db.command({ ping: 1 }); return { ok: true }; }
    catch (err) { return { ok: false, detail: String(err) }; }
  }

  async close(): Promise<void> { if (this.client) { await this.client.close(); this.client = null; } }
}
