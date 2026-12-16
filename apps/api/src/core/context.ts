import { createPrismaClient, type PrismaClient } from "@omni/db";
import type { Env } from "../config/env.js";
import { EvolutionClient } from "../modules/channel-evolution/client.js";
import { FieldCipher } from "./crypto.js";
import { createLogger, type Logger } from "./logger.js";
import { createQueues, type Queues } from "./queues.js";
import { createRedis, type Redis } from "./redis.js";

/** Dependências compartilhadas, montadas uma vez e passadas explicitamente (facilita testes). */
export interface AppContext {
  env: Env;
  logger: Logger;
  prisma: PrismaClient;
  redis: Redis;
  queues: Queues;
  evolution: EvolutionClient;
  cipher: FieldCipher;
  close(): Promise<void>;
}

export function createContext(env: Env, overrides: Partial<Pick<AppContext, "evolution" | "logger">> = {}): AppContext {
  const logger = overrides.logger ?? createLogger(env.LOG_LEVEL, env.NODE_ENV === "development");
  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedis(env.REDIS_URL);
  const queues = createQueues(redis);
  const evolution = overrides.evolution ?? new EvolutionClient(env.EVOLUTION_BASE_URL, env.EVOLUTION_API_KEY);
  return {
    env,
    logger,
    prisma,
    redis,
    queues,
    evolution,
    cipher: new FieldCipher(env.APP_ENCRYPTION_KEY),
    async close() {
      await queues.close();
      await prisma.$disconnect();
      redis.disconnect();
    },
  };
}
