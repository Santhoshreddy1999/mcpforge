import { parseArgs } from "node:util";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import express from "express";
import * as config from "./config.js";
import { registry } from "./adapters/index.js";
import { registerTools } from "./tools/index.js";
import { registerResources } from "./resources/index.js";
import { registerPrompts } from "./prompts.js";
import { getSettings, resetSettings, loadEnvFile } from "./settings.js";
import { setupLogging, log } from "./logs.js";
import { useLocalMode, useHttpMode } from "./auth.js";

function buildServer(): McpServer {
  const server = new McpServer({ name: config.SERVER_NAME, version: config.VERSION });
  registerTools(server);
  registerResources(server);
  registerPrompts(server);
  return server;
}

async function shutdown(): Promise<void> { await registry.close(); }

async function check(): Promise<number> {
  const results = await registry.check();
  console.log(JSON.stringify({ server: config.SERVER_NAME, version: config.VERSION, integrations: results }, null, 2));
  await shutdown();
  return Object.values(results).every(r => r.ok) ? 0 : 1;
}

async function serveStdio(server: McpServer): Promise<void> {
  useLocalMode();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  log("INFO", "serving over stdio", { transport: "stdio" });
}

async function serveHttp(server: McpServer): Promise<void> {
  const settings = getSettings();
  useHttpMode();
  const app = express();
  app.get("/healthz", (_req, res) => { res.json({ status: "ok" }); });
  app.get("/readyz", async (_req, res) => {
    const results = await registry.check();
    const ok = Object.values(results).every(r => r.ok);
    res.status(ok ? 200 : 503).json({ status: ok ? "ok" : "degraded", integrations: results });
  });
  const { StreamableHTTPServerTransport } = await import("@modelcontextprotocol/sdk/server/streamableHttp.js");
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  app.all(settings.path, async (req, res) => { await transport.handleRequest(req, res); });
  await server.connect(transport);
  const httpServer = app.listen(settings.port, settings.host, () => {
    log("INFO", "serving", { transport: settings.transport, host: settings.host, port: settings.port, path: settings.path });
  });
  const onSignal = () => { httpServer.close(); shutdown().then(() => process.exit(0)); };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
}

export async function main(argv?: string[]): Promise<number> {
  const { values: args } = parseArgs({
    args: argv ?? process.argv.slice(2),
    options: {
      transport: { type: "string" }, host: { type: "string" }, port: { type: "string" },
      "env-file": { type: "string" }, check: { type: "boolean", default: false },
      version: { type: "boolean", default: false },
    },
    strict: false,
  });
  if (args.version) { console.log(`${config.SERVER_NAME} ${config.VERSION}`); return 0; }
  if (args.transport) process.env.MCP_TRANSPORT = args.transport;
  if (args.host) process.env.MCP_HOST = args.host;
  if (args.port) process.env.MCP_PORT = args.port;
  resetSettings();
  if (args["env-file"]) loadEnvFile(args["env-file"] as string);
  const settings = getSettings();
  setupLogging(settings.logLevel, settings.logFormat);
  if (args.check) return await check();
  const server = buildServer();
  if (settings.transport === "stdio") await serveStdio(server);
  else await serveHttp(server);
  return 0;
}

main().catch(err => { console.error(`${config.SERVER_NAME}: ${err}`); process.exit(2); });
