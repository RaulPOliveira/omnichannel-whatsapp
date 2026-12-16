import { Worker, type Job } from "bullmq";
import type { AppContext } from "./core/context.js";
import { RetryLaterError } from "./core/errors.js";
import { QUEUE_EVOLUTION_EVENTS, QUEUE_MEDIA, QUEUE_OUTBOUND, type EvolutionEventJob, type MediaJob, type OutboundJob } from "./core/queues.js";
import { downloadMedia } from "./modules/channel-evolution/media.worker.js";
import { processWebhookEvent, type MessageHooks } from "./modules/channel-evolution/processor.js";
import { sendOutbound } from "./modules/messaging/outbound.worker.js";

export interface RunningWorkers {
  close(): Promise<void>;
  sweep(): Promise<void>;
}

/**
 * Sobe os consumidores das filas. Eventos são processados com concorrência limitada; mensagens do
 * mesmo cliente são serializadas pelas chaves únicas e pela ordem de chegada (trava por conversa
 * entra na Fase 4, junto com a janela de agrupamento do BOT).
 */
export function startWorkers(ctx: AppContext, hooks: MessageHooks = {}): RunningWorkers {
  const connection = ctx.redis.duplicate();

  const events = new Worker<EvolutionEventJob>(
    QUEUE_EVOLUTION_EVENTS,
    async (job) => processWebhookEvent(ctx, job.data.webhookEventId, hooks),
    { connection, concurrency: 4 },
  );
  const outbound = new Worker<OutboundJob>(QUEUE_OUTBOUND, async (job) => sendOutbound(ctx, job.data.outboundId), {
    connection,
    concurrency: 2,
  });
  const media = new Worker<MediaJob>(QUEUE_MEDIA, async (job) => downloadMedia(ctx, job.data.messageId), { connection, concurrency: 2 });

  const logFailure = (name: string) => (job: Job | undefined, err: Error) => {
    const level = err instanceof RetryLaterError ? "debug" : "warn";
    ctx.logger[level]({ queue: name, jobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message }, "job falhou");
  };
  events.on("failed", logFailure(QUEUE_EVOLUTION_EVENTS));
  media.on("failed", logFailure(QUEUE_MEDIA));
  outbound.on("failed", async (job, err) => {
    logFailure(QUEUE_OUTBOUND)(job, err);
    // esgotou as tentativas: marca como falha definitiva (o painel mostra o erro)
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      await ctx.prisma.outboundMessage
        .updateMany({ where: { id: job.data.outboundId, status: { in: ["QUEUED", "SENDING"] } }, data: { status: "FAILED", lastError: err.message.slice(0, 1000) } })
        .catch(() => undefined);
    }
  });
  for (const w of [events, outbound, media]) w.on("error", (err) => ctx.logger.error({ err }, "erro no worker"));

  /** Recupera o que ficou para trás (Redis fora do ar no momento do webhook, queda do worker). */
  const sweep = async () => {
    const minuteAgo = new Date(Date.now() - 60_000);
    const pending = await ctx.prisma.webhookEvent.findMany({ where: { status: "RECEIVED", receivedAt: { lt: minuteAgo } }, select: { id: true }, take: 200 });
    for (const { id } of pending) {
      const job = await ctx.queues.events.getJob(id);
      if (!job) await ctx.queues.events.add("process", { webhookEventId: id }, { jobId: id });
      else if (await job.isFailed()) await job.retry();
    }
    const queued = await ctx.prisma.outboundMessage.findMany({ where: { status: "QUEUED", createdAt: { lt: minuteAgo } }, select: { id: true }, take: 200 });
    for (const { id } of queued) {
      const job = await ctx.queues.outbound.getJob(id);
      if (!job) await ctx.queues.outbound.add("send", { outboundId: id }, { jobId: id });
    }
    // Travado em SENDING (worker caiu no meio do envio): não reenvia, pois pode ter saído.
    await ctx.prisma.outboundMessage.updateMany({
      where: { status: "SENDING", createdAt: { lt: new Date(Date.now() - 5 * 60_000) } },
      data: { status: "FAILED", lastError: "[resultado incerto, não repetido] envio interrompido" },
    });
    // Retenção: o payload bruto dos webhooks só serve para auditoria e diagnóstico recentes.
    // As mensagens continuam guardadas na tabela messages.
    await ctx.prisma.webhookEvent.deleteMany({
      where: {
        status: { in: ["PROCESSED", "IGNORED"] },
        receivedAt: { lt: new Date(Date.now() - ctx.env.WEBHOOK_EVENTS_RETENTION_DAYS * 86_400_000) },
      },
    });
  };

  return {
    sweep,
    async close() {
      await Promise.all([events.close(), outbound.close(), media.close()]);
      connection.disconnect();
    },
  };
}
