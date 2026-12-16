import { createServer } from "node:http";
import { loadEnv } from "./config/env.js";
import { createContext } from "./core/context.js";
import { startWorkers } from "./workers.js";

const env = loadEnv();
const ctx = createContext(env);
const workers = startWorkers(ctx);

const sweepTimer = setInterval(() => {
  workers.sweep().catch((err) => ctx.logger.error({ err }, "varredura falhou"));
}, 60_000);

// Health check do container worker
const health = createServer(async (_req, res) => {
  try {
    await ctx.redis.ping();
    res.writeHead(200).end("ok");
  } catch {
    res.writeHead(503).end("redis indisponível");
  }
}).listen(env.WORKER_HEALTH_PORT, "0.0.0.0");

const shutdown = async (signal: string) => {
  ctx.logger.info({ signal }, "encerrando worker");
  clearInterval(sweepTimer);
  health.close();
  await workers.close();
  await ctx.close();
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
ctx.logger.info("worker iniciado");
