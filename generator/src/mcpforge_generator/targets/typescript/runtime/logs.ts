let _level = "INFO";
let _format = "text";
const LEVELS: Record<string, number> = { DEBUG: 10, INFO: 20, WARNING: 30, ERROR: 40 };

export function setupLogging(level: string, format: string): void {
  _level = level.toUpperCase();
  _format = format.toLowerCase();
}

export function log(level: string, message: string, data?: Record<string, unknown>): void {
  const num = LEVELS[level.toUpperCase()] ?? 20;
  if (num < (LEVELS[_level] ?? 20)) return;
  if (_format === "json") {
    const entry = { ts: new Date().toISOString(), level: level.toUpperCase(), msg: message, ...data };
    process.stderr.write(JSON.stringify(entry) + "\n");
  } else {
    const extra = data ? " " + JSON.stringify(data) : "";
    process.stderr.write(`[${level.toUpperCase()}] ${message}${extra}\n`);
  }
}
