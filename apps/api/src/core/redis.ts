import { Redis } from "ioredis";

/** maxRetriesPerRequest: null é exigido pelo BullMQ para conexões bloqueantes. */
export function createRedis(url: string): Redis {
  return new Redis(url, { maxRetriesPerRequest: null, enableReadyCheck: true });
}

export type { Redis };
