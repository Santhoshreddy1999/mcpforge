import { Adapter, AdapterError } from "./base.js";
import { renderString, toJsonable } from "../jsonutil.js";

export class SqlDatabase extends Adapter {
  kind = "sql";
  private dialect: string;
  private dsnEnv: string;
  private readOnly: boolean;
  private pool: any = null;

  constructor(id: string, name: string, options: Record<string, any>) {
    super(id, name);
    this.dialect = options.dialect ?? "postgres";
    this.dsnEnv = options.dsnEnv ?? `${id.toUpperCase()}_DSN`;
    this.readOnly = options.readOnly ?? false;
  }

  private async getPool(): Promise<any> {
    if (this.pool) return this.pool;
    const dsn = process.env[this.dsnEnv];
    if (!dsn) throw this.error(`Missing environment variable ${this.dsnEnv}`, { code: "missing_dsn" });
    if (this.dialect === "postgres") {
      const pg = await import("pg");
      this.pool = new pg.default.Pool({ connectionString: dsn });
    } else {
      const mysql2 = await import("mysql2/promise");
      this.pool = await mysql2.createPool(dsn);
    }
    return this.pool;
  }

  private compileStatement(statement: string, args: Record<string, unknown>): { text: string; values: unknown[] } {
    const values: unknown[] = [];
    const text = statement.replace(/:(\$?[A-Za-z_][A-Za-z0-9_]*)/g, (_m, name) => {
      const val = renderString(`{${name}}`, args);
      values.push(val);
      return this.dialect === "postgres" ? `$${values.length}` : "?";
    });
    return { text, values };
  }

  async fetchMany(statement: string, args: Record<string, unknown>, maxRows: number, write: boolean): Promise<unknown[]> {
    const { text, values } = this.compileStatement(statement, args);
    const pool = await this.getPool();
    if (this.dialect === "postgres") {
      const result = await pool.query(text, values);
      return (result.rows as unknown[]).slice(0, maxRows).map(toJsonable);
    }
    const [rows] = await pool.query(text, values);
    return (rows as unknown[]).slice(0, maxRows).map(toJsonable);
  }

  async fetchOne(statement: string, args: Record<string, unknown>, write: boolean): Promise<unknown> {
    const rows = await this.fetchMany(statement, args, 1, write);
    return rows[0] ?? null;
  }

  async fetchScalar(statement: string, args: Record<string, unknown>, write: boolean): Promise<unknown> {
    const row = await this.fetchOne(statement, args, write) as Record<string, unknown> | null;
    if (row === null) return null;
    const vals = Object.values(row);
    return vals[0] ?? null;
  }

  async execute(statement: string, args: Record<string, unknown>, requireMatch = false): Promise<Record<string, unknown>> {
    const { text, values } = this.compileStatement(statement, args);
    const pool = await this.getPool();
    if (this.dialect === "postgres") {
      const result = await pool.query(text, values);
      if (requireMatch && result.rowCount === 0) throw this.error("No rows matched.", { code: "no_match" });
      return { rowcount: result.rowCount };
    }
    const [result] = await pool.query(text, values);
    const count = (result as any).affectedRows ?? 0;
    if (requireMatch && count === 0) throw this.error("No rows matched.", { code: "no_match" });
    return { rowcount: count };
  }

  async check(): Promise<Record<string, unknown>> {
    try {
      const pool = await this.getPool();
      if (this.dialect === "postgres") await pool.query("SELECT 1");
      else await pool.query("SELECT 1");
      return { ok: true, detail: "connected" };
    } catch (err) { return { ok: false, detail: String(err) }; }
  }

  async close(): Promise<void> { if (this.pool) { await this.pool.end(); this.pool = null; } }
}
