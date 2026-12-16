import type { FastifyInstance } from "fastify";
import type { AppContext } from "../../core/context.js";
import { isUniqueViolation } from "../../core/errors.js";
import { newId } from "../../core/ids.js";
import { normalizeEventName, stripSecrets, webhookDedupeKey } from "./normalizer.js";
import { webhookEnvelopeSchema } from "./schemas.js";
import { verifyEvolutionJwt } from "./webhook-auth.js";

/** Eventos que o sistema processa; os demais são gravados como IGNORED. */
export const HANDLED_EVENTS = new Set([
  "messages.upsert",
  "messages.update",
  "send.message",
  "connection.update",
  "qrcode.updated",
  "contacts.update",
]);

/**
 * Recepção de webhooks da Evolution. Só é alcançável pela rede Docker interna (o Caddy devolve 404
 * para /webhooks/*). Responde rápido: grava o evento (camada 1 de idempotência) e enfileira.
 * Códigos 400/401/404 não são repetidos pela Evolution (WEBHOOK_RETRY_NON_RETRYABLE_STATUS_CODES).
 */
export async function registerEvolutionWebhook(app: FastifyInstance, ctx: AppContext) {
  app.post<{ Params: { instanceId: string } }>("/webhooks/evolution/:instanceId", async (req, reply) => {
    const { instanceId } = req.params;
    const instance = /^[0-9a-f-]{36}$/i.test(instanceId)
      ? await ctx.prisma.whatsappInstance.findFirst({ where: { id: instanceId, deletedAt: null } })
      : null;
    if (!instance) return reply.code(404).send({ error: "instancia_desconhecida" });

    const secret = ctx.cipher.decrypt(instance.webhookSecretEnc);
    if (!(await verifyEvolutionJwt(req.headers.authorization, secret))) {
      req.log.warn({ instanceId }, "webhook recusado: JWT inválido");
      return reply.code(401).send({ error: "assinatura_invalida" });
    }

    const parsed = webhookEnvelopeSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "payload_invalido" });
    const envelope = parsed.data;
    if (envelope.instance !== instance.evolutionName) {
      req.log.warn({ instanceId, received: envelope.instance }, "webhook recusado: instância não confere");
      return reply.code(401).send({ error: "instancia_nao_confere" });
    }

    const event = normalizeEventName(envelope.event);
    const handled = HANDLED_EVENTS.has(event);
    const dedupeKey = webhookDedupeKey(instance.id, event, envelope.data, envelope.date_time);
    const id = newId();
    try {
      await ctx.prisma.webhookEvent.create({
        data: {
          id,
          instanceId: instance.id,
          event,
          dedupeKey,
          payload: stripSecrets(envelope) as object,
          status: handled ? "RECEIVED" : "IGNORED",
          processedAt: handled ? null : new Date(),
        },
      });
    } catch (err) {
      if (isUniqueViolation(err)) return reply.code(200).send({ ok: true, duplicate: true });
      throw err;
    }

    if (handled) {
      // jobId = id do evento: o mesmo evento nunca entra duas vezes na fila (camada 3).
      // Se o Redis falhar aqui, o evento fica RECEIVED e a varredura do worker o enfileira depois.
      try {
        await ctx.queues.events.add("process", { webhookEventId: id }, { jobId: id });
      } catch (err) {
        req.log.error({ err, id }, "falha ao enfileirar evento; será recuperado pela varredura");
      }
    }
    return reply.code(200).send({ ok: true });
  });
}
