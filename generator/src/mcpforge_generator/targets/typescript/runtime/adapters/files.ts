import * as fs from "node:fs/promises";
import * as path from "node:path";
import { Adapter, AdapterError } from "./base.js";
import { renderString } from "../jsonutil.js";

export class FileStore extends Adapter {
  kind = "filesystem";
  private rootEnv: string;
  private root: string;
  private readOnly: boolean;
  private maxFileBytes: number;
  private allowedExtensions: string[];

  constructor(id: string, name: string, options: Record<string, any>) {
    super(id, name);
    this.rootEnv = options.rootEnv ?? "";
    this.root = options.root ?? ".";
    this.readOnly = options.readOnly ?? false;
    this.maxFileBytes = options.maxFileBytes ?? 10_485_760;
    this.allowedExtensions = options.allowedExtensions ?? [];
  }

  private resolveRoot(): string {
    return (this.rootEnv ? process.env[this.rootEnv] : null) ?? this.root;
  }

  private safePath(target: string): string {
    const root = path.resolve(this.resolveRoot());
    const full = path.resolve(root, target);
    if (!full.startsWith(root + path.sep) && full !== root) throw this.error("Path escapes root", { code: "path_escape" });
    return full;
  }

  async run(operation: string, args: Record<string, unknown>, opts: Record<string, any>): Promise<unknown> {
    const target = String(renderString(opts.path, args) ?? "");
    const full = this.safePath(target);
    switch (operation) {
      case "read_text": return await fs.readFile(full, "utf-8");
      case "write_text": {
        if (this.readOnly) throw this.error("Read-only filesystem");
        const content = String(renderString(opts.content, args) ?? "");
        const mode = opts.write_mode ?? "upsert";
        if (mode === "create") {
          try { await fs.access(full); throw this.error("File already exists", { code: "exists" }); } catch {}
        }
        await fs.mkdir(path.dirname(full), { recursive: true });
        await fs.writeFile(full, content);
        return { written: content.length };
      }
      case "append_text": {
        if (this.readOnly) throw this.error("Read-only filesystem");
        const content = String(renderString(opts.content, args) ?? "");
        await fs.appendFile(full, content);
        return { appended: content.length };
      }
      case "delete": {
        if (this.readOnly) throw this.error("Read-only filesystem");
        await fs.unlink(full);
        return { deleted: true };
      }
      case "stat": {
        const stat = await fs.stat(full);
        return { size: stat.size, modified: stat.mtime.toISOString(), isDirectory: stat.isDirectory() };
      }
      case "list_dir": {
        const entries = await fs.readdir(full);
        return entries.slice(0, opts.max_results ?? 1000);
      }
      case "search": {
        const query = String(renderString(opts.query, args) ?? "");
        const entries = await fs.readdir(full, { recursive: true });
        return (entries as string[]).filter(e => e.includes(query)).slice(0, opts.max_results ?? 100);
      }
      default: throw this.error(`Unsupported operation: ${operation}`);
    }
  }
}
