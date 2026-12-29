/**
 * Structured JSON logger with redaction guardrails.
 * Precise coordinates, salary figures, secrets, and PINs must never be logged.
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const REDACTED_KEYS = new Set([
  "password",
  "secret",
  "token",
  "pin",
  "badge",
  "latitude",
  "longitude",
  "lat",
  "lng",
  "salary",
  "payrate",
  "pay_rate",
  "amount",
  "amountminor",
  "amount_minor",
  "authorization",
  "cookie",
]);

function redactObject(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (REDACTED_KEYS.has(key.toLowerCase())) {
      out[key] = "[REDACTED]";
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      out[key] = redactObject(value as Record<string, unknown>);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function createLogger(
  service: "web" | "worker",
  minLevel: LogLevel = "info",
) {
  function emit(
    level: LogLevel,
    message: string,
    context: Record<string, unknown> = {},
  ): void {
    if (LEVEL_RANK[level] < LEVEL_RANK[minLevel]) {
      return;
    }
    const entry = {
      ts: new Date().toISOString(),
      level,
      service,
      msg: message,
      ...redactObject(context),
    };
    const line = JSON.stringify(entry);
    if (level === "error") {
      console.error(line);
    } else if (level === "warn") {
      console.warn(line);
    } else {
      console.log(line);
    }
  }

  return {
    debug: (msg: string, ctx?: Record<string, unknown>) =>
      emit("debug", msg, ctx),
    info: (msg: string, ctx?: Record<string, unknown>) =>
      emit("info", msg, ctx),
    warn: (msg: string, ctx?: Record<string, unknown>) =>
      emit("warn", msg, ctx),
    error: (msg: string, ctx?: Record<string, unknown>) =>
      emit("error", msg, ctx),
  };
}
