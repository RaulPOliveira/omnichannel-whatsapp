import { loadEnv } from "./config/env.js";
import { createContext } from "./core/context.js";
import { buildServer } from "./http/server.js";

const env = loadEnv();
const ctx = createContext(env);
const app = await buildServer(ctx);

const shutdown = async (signal: string) => {
  ctx.logger.info({ signal }, "encerrando api");
  await app.close();
  await ctx.close();
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

await app.listen({ host: "0.0.0.0", port: env.PORT });
