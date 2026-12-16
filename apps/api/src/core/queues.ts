import { Queue, type JobsOptions } from "bullmq";
import type { Redis } from "ioredis";

export const QUEUE_EVOLUTION_EVENTS = "evolution-events";
export const QUEUE_OUTBOUND = "outbound-messages";
export const QUEUE_MEDIA = "media-download";

export interface EvolutionEventJob {
  webhookEventId: string;
}
export interface OutboundJob {
  outboundId: string;
}
export interface MediaJob {
  messageId: string;
}

const defaults: JobsOptions = {
  attempts: 8,
  backoff: { type: "exponential", delay: 1000 },
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 5000 },
};

export interface Queues {
  events: Queue<EvolutionEventJob>;
  outbound: Queue<OutboundJob>;
  media: Queue<MediaJob>;
  close(): Promise<void>;
}

export function createQueues(connection: Redis): Queues {
  const events = new Queue<EvolutionEventJob>(QUEUE_EVOLUTION_EVENTS, { connection, defaultJobOptions: defaults });
  // Envio NÃO é repetido às cegas: o worker decide quando é seguro tentar de novo (ver outbound.worker.ts).
  const outbound = new Queue<OutboundJob>(QUEUE_OUTBOUND, {
    connection,
    defaultJobOptions: { ...defaults, attempts: 5, backoff: { type: "exponential", delay: 2000 } },
  });
  const media = new Queue<MediaJob>(QUEUE_MEDIA, { connection, defaultJobOptions: { ...defaults, attempts: 5 } });
  return {
    events,
    outbound,
    media,
    async close() {
      await Promise.all([events.close(), outbound.close(), media.close()]);
    },
  };
}
