import { pino, type Logger } from "pino";

/** Campos que nunca podem aparecer nos logs (segredos e chaves). */
export const REDACT_PATHS = [
  "apikey",
  "*.apikey",
  "headers.authorization",
  "headers.apikey",
  "req.headers.authorization",
  "req.headers.apikey",
  "authorization",
  "password",
  "*.password",
  "token",
  "*.token",
];

export function createLogger(level: string, pretty = false): Logger {
  return pino({
    level,
    redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
    ...(pretty ? { transport: { target: "pino-pretty" } } : {}),
  });
}

export type { Logger };
