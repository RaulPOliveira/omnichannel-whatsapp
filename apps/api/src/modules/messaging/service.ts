import { z } from "zod";
import type { AppContext } from "../../core/context.js";
import { AppError, isUniqueViolation, notFound } from "../../core/errors.js";
import { newId } from "../../core/ids.js";
import { checkCanSend, type SendOrigin } from "./rules.js";

export const outboundPayloadSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string().trim().min(1).max(4096) }),
  z.object({
    type: z.literal("media"),
    mediatype: z.enum(["image", "video", "document"]),
    /** URL https ou conteúdo em base64 (sem o prefixo data:) */
    media: z.string().min(1),
    mimetype: z.string().optional(),
    fileName: z.string().max(255).optional(),
    caption: z.string().max(1024).optional(),
  }),
  z.object({ type: z.literal("audio"), audio: z.string().min(1) }),
]);
export type OutboundPayload = z.infer<typeof outboundPayloadSchema>;

export interface EnqueueInput {
  conversationId: string;
  origin: SendOrigin;
  idempotencyKey: string;
  payload: OutboundPayload;
  triggerMessageId?: string | null;
  automationRunId?: string | null;
  sentById?: string | null;
}

/**
 * ÚNICA porta de saída de mensagens. Aplica as regras (nunca iniciar conversa, gatilho do BOT),
 * grava a intenção de envio com chave de idempotência (camada 5) e enfileira.
 */
export async function enqueueOutbound(ctx: AppContext, input: EnqueueInput) {
  const existing = await ctx.prisma.outboundMessage.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (existing) return { outbound: existing, duplicate: true };

  const conversation = await ctx.prisma.conversation.findUnique({
    where: { id: input.conversationId },
    include: { instance: true, contact: true },
  });
  if (!conversation) throw notFound("Conversa");
  if (conversation.instance.deletedAt) throw new AppError(409, "NUMERO_REMOVIDO", "O número desta conversa foi removido.");
  if (conversation.instance.connectionStatus !== "OPEN") {
    throw new AppError(409, "NUMERO_DESCONECTADO", "O número de WhatsApp desta conversa não está conectado.");
  }
  if (!conversation.contact.phoneE164 && !conversation.remoteJid) {
    throw new AppError(409, "CLIENTE_SEM_TELEFONE", "Cliente sem telefone conhecido.");
  }

  const customerMessage = await ctx.prisma.message.findFirst({
    where: { conversationId: conversation.id, fromMe: false },
    select: { id: true },
  });
  const trigger = input.triggerMessageId
    ? await ctx.prisma.message.findUnique({
        where: { id: input.triggerMessageId },
        select: { conversationId: true, fromMe: true, waTimestamp: true },
      })
    : null;

  const check = checkCanSend({
    origin: input.origin,
    conversationId: conversation.id,
    customerHasWritten: Boolean(customerMessage),
    trigger,
  });
  if (!check.ok) {
    ctx.logger.warn({ conversationId: conversation.id, origin: input.origin, code: check.code }, "envio bloqueado pelas regras");
    throw new AppError(409, check.code, check.reason);
  }

  try {
    const outbound = await ctx.prisma.outboundMessage.create({
      data: {
        id: newId(),
        idempotencyKey: input.idempotencyKey,
        instanceId: conversation.instanceId,
        conversationId: conversation.id,
        ticketId: conversation.currentTicketId,
        origin: input.origin,
        triggerMessageId: input.triggerMessageId ?? null,
        automationRunId: input.automationRunId ?? null,
        sentById: input.sentById ?? null,
        payload: input.payload as object,
      },
    });
    await ctx.queues.outbound.add("send", { outboundId: outbound.id }, { jobId: outbound.id });
    return { outbound, duplicate: false };
  } catch (err) {
    if (isUniqueViolation(err)) {
      const again = await ctx.prisma.outboundMessage.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (again) return { outbound: again, duplicate: true };
    }
    throw err;
  }
}
