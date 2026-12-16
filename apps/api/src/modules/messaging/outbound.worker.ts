import { UnrecoverableError } from "bullmq";
import type { AppContext } from "../../core/context.js";
import { isUniqueViolation } from "../../core/errors.js";
import { newId } from "../../core/ids.js";
import { EvolutionError, type SendResult } from "../channel-evolution/client.js";
import { toEvolutionNumber } from "../channel-evolution/jid.js";
import { humanTypingDelayMs, isSafeToRetry } from "./rules.js";
import type { OutboundPayload } from "./service.js";

/**
 * Envia uma mensagem já aprovada pela porta de saída.
 * Prioridade: nunca duplicar. Só repete quando a mensagem certamente não saiu.
 */
export async function sendOutbound(ctx: AppContext, outboundId: string): Promise<"SENT" | "SKIPPED"> {
  // Reserva o envio: só um worker passa de QUEUED/FAILED-recuperável para SENDING.
  const claimed = await ctx.prisma.outboundMessage.updateMany({
    where: { id: outboundId, status: "QUEUED" },
    data: { status: "SENDING", attempts: { increment: 1 } },
  });
  if (claimed.count === 0) return "SKIPPED"; // já enviado, bloqueado ou em andamento

  const outbound = await ctx.prisma.outboundMessage.findUniqueOrThrow({
    where: { id: outboundId },
    include: { instance: true },
  });
  const conversation = await ctx.prisma.conversation.findUniqueOrThrow({
    where: { id: outbound.conversationId },
    include: { contact: true },
  });
  const number = conversation.contact.phoneE164 ? toEvolutionNumber(conversation.contact.phoneE164) : conversation.remoteJid;
  const payload = outbound.payload as OutboundPayload;
  const automatic = outbound.origin === "BOT" || outbound.origin === "SISTEMA";
  const name = outbound.instance.evolutionName;

  let result: SendResult;
  try {
    if (payload.type === "text") {
      result = await ctx.evolution.sendText(name, {
        number,
        text: payload.text,
        ...(automatic ? { delay: humanTypingDelayMs(payload.text) } : {}),
      });
    } else if (payload.type === "media") {
      result = await ctx.evolution.sendMedia(name, {
        number,
        mediatype: payload.mediatype,
        media: payload.media,
        ...(payload.mimetype ? { mimetype: payload.mimetype } : {}),
        ...(payload.fileName ? { fileName: payload.fileName } : {}),
        ...(payload.caption ? { caption: payload.caption } : {}),
      });
    } else {
      result = await ctx.evolution.sendWhatsAppAudio(name, { number, audio: payload.audio });
    }
  } catch (err) {
    if (err instanceof EvolutionError && isSafeToRetry(err)) {
      await ctx.prisma.outboundMessage.update({
        where: { id: outboundId },
        data: { status: "QUEUED", lastError: err.message.slice(0, 1000) },
      });
      throw err; // BullMQ tenta de novo com backoff
    }
    const uncertain = err instanceof EvolutionError && err.outcomeUnknown;
    await ctx.prisma.outboundMessage.update({
      where: { id: outboundId },
      data: {
        status: "FAILED",
        lastError: `${uncertain ? "[resultado incerto, não repetido] " : ""}${(err as Error).message}`.slice(0, 1000),
      },
    });
    throw new UnrecoverableError((err as Error).message);
  }

  const waMessageId = result?.key?.id ?? null;
  await ctx.prisma.outboundMessage.update({
    where: { id: outboundId },
    data: { status: "SENT", waMessageId, sentAt: new Date(), lastError: null },
  });

  if (waMessageId) {
    const body = payload.type === "text" ? payload.text : payload.type === "media" ? payload.caption ?? null : null;
    const type = payload.type === "text" ? "TEXT" : payload.type === "audio" ? "AUDIO" : payload.mediatype === "image" ? "IMAGE" : payload.mediatype === "video" ? "VIDEO" : "DOCUMENT";
    try {
      await ctx.prisma.message.create({
        data: {
          id: newId(),
          instanceId: outbound.instanceId,
          conversationId: outbound.conversationId,
          ticketId: outbound.ticketId,
          waMessageId,
          fromMe: true,
          direction: "OUTBOUND",
          origin: outbound.origin,
          type,
          body,
          waTimestamp: new Date(),
          status: "SENT",
          sentById: outbound.sentById,
        },
      });
      await ctx.prisma.conversation.update({
        where: { id: outbound.conversationId },
        data: { lastMessageAt: new Date(), lastMessagePreview: (body ?? "Mídia").slice(0, 120) },
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      // o eco do webhook chegou antes: garante a origem correta
      await ctx.prisma.message.update({
        where: { instanceId_waMessageId: { instanceId: outbound.instanceId, waMessageId } },
        data: { origin: outbound.origin, sentById: outbound.sentById },
      });
    }
  }
  return "SENT";
}
