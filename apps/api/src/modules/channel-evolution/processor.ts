import type { AppContext } from "../../core/context.js";
import { isUniqueViolation, RetryLaterError } from "../../core/errors.js";
import { newId } from "../../core/ids.js";
import { upsertContact, upsertConversation } from "../conversations/store.js";
import {
  isStatusAdvance,
  mapConnectionState,
  mapMessageStatus,
  MEDIA_TYPES,
  normalizeMessage,
  type NormalizedMessage,
} from "./normalizer.js";
import { connectionUpdateSchema, messageDataSchema, messageUpdateSchema, qrcodeUpdateSchema } from "./schemas.js";

export type ProcessResult = "PROCESSED" | "IGNORED";

/** Chave no Redis com o QR Code mais recente de cada número (expira sozinho). */
export const qrKey = (instanceId: string) => `omni:qrcode:${instanceId}`;

/** Ponto de extensão para a Fase 4 (regras do BOT, tempo real). */
export interface MessageHooks {
  onMessageStored?(ctx: AppContext, info: { messageId: string; conversationId: string; message: NormalizedMessage; origin: string }): Promise<void>;
}

export async function processWebhookEvent(ctx: AppContext, webhookEventId: string, hooks: MessageHooks = {}): Promise<ProcessResult | "SKIPPED"> {
  const evt = await ctx.prisma.webhookEvent.findUnique({ where: { id: webhookEventId } });
  if (!evt || evt.status === "PROCESSED" || evt.status === "IGNORED") return "SKIPPED";
  if (!evt.instanceId) return "SKIPPED";
  const payload = evt.payload as { data?: unknown; date_time?: string };

  try {
    let result: ProcessResult;
    switch (evt.event) {
      case "messages.upsert":
      case "send.message":
        result = await handleMessage(ctx, evt.instanceId, evt.event, payload.data, hooks);
        break;
      case "messages.update":
        result = await handleMessageUpdate(ctx, evt.instanceId, payload.data);
        break;
      case "connection.update":
        result = await handleConnection(ctx, evt.instanceId, payload.data);
        break;
      case "qrcode.updated":
        result = await handleQrcode(ctx, evt.instanceId, payload.data);
        break;
      default:
        result = "IGNORED";
    }
    await ctx.prisma.webhookEvent.update({ where: { id: evt.id }, data: { status: result, processedAt: new Date(), error: null } });
    return result;
  } catch (err) {
    if (!(err instanceof RetryLaterError)) {
      await ctx.prisma.webhookEvent.update({ where: { id: evt.id }, data: { status: "FAILED", error: String((err as Error).message).slice(0, 1000) } });
    }
    throw err;
  }
}

async function handleMessage(ctx: AppContext, instanceId: string, event: string, rawData: unknown, hooks: MessageHooks): Promise<ProcessResult> {
  const parsed = messageDataSchema.safeParse(rawData);
  if (!parsed.success) return "IGNORED";
  const msg = normalizeMessage(parsed.data);

  // Grupos, status, canais e mensagens de protocolo não fazem parte do atendimento.
  if (msg.chatKind !== "user" && msg.chatKind !== "lid") return "IGNORED";
  if (!msg.isContent || msg.type === "REACTION") return "IGNORED";
  if (!msg.phoneE164 && !msg.lid) return "IGNORED";

  // Já gravada? (camada 2 de idempotência) Apenas atualiza o status, se avançou.
  const existing = await ctx.prisma.message.findUnique({ where: { instanceId_waMessageId: { instanceId, waMessageId: msg.waMessageId } } });
  if (existing) return "PROCESSED";

  // Origem de mensagens fromMe: enviada pelo sistema (conhecemos o ID) ou pelo celular.
  let origin: "CLIENTE" | "ATENDENTE_PAINEL" | "ATENDENTE_CELULAR" | "BOT" | "SISTEMA" = "CLIENTE";
  let outboundId: string | null = null;
  let sentById: string | null = null;
  if (msg.fromMe) {
    const outbound = await ctx.prisma.outboundMessage.findFirst({ where: { instanceId, waMessageId: msg.waMessageId } });
    if (outbound) {
      origin = outbound.origin === "CLIENTE" ? "SISTEMA" : outbound.origin;
      outboundId = outbound.id;
      sentById = outbound.sentById;
    } else {
      // O eco de um envio nosso pode chegar antes de a Evolution responder ao envio.
      // Se há envio em andamento nesse número, espera e tenta de novo antes de concluir "celular".
      const sending = await ctx.prisma.outboundMessage.count({
        where: { instanceId, status: "SENDING", createdAt: { gt: new Date(Date.now() - 2 * 60_000) } },
      });
      if (sending > 0) throw new RetryLaterError("envio em andamento; aguardando ID para classificar a origem");
      origin = event === "send.message" ? "SISTEMA" : "ATENDENTE_CELULAR";
    }
  }

  const stored = await ctx.prisma.$transaction(async (tx) => {
    const { contact } = await upsertContact(tx, {
      phoneE164: msg.phoneE164,
      lid: msg.lid,
      pushName: msg.pushName,
      inbound: !msg.fromMe,
      at: msg.timestamp,
    });
    const conversation = await upsertConversation(tx, { instanceId, contactId: contact.id, remoteJid: msg.remoteJid });
    try {
      const message = await tx.message.create({
        data: {
          id: newId(),
          instanceId,
          conversationId: conversation.id,
          ticketId: conversation.currentTicketId,
          waMessageId: msg.waMessageId,
          fromMe: msg.fromMe,
          direction: msg.fromMe ? "OUTBOUND" : "INBOUND",
          origin,
          type: msg.type,
          body: msg.body,
          waTimestamp: msg.timestamp,
          status: msg.fromMe ? "SENT" : "DELIVERED",
          quotedWaId: msg.quotedWaId,
          sentById,
          raw: rawData as object,
        },
      });
      const newer = !conversation.lastMessageAt || conversation.lastMessageAt <= msg.timestamp;
      await tx.conversation.update({
        where: { id: conversation.id },
        data: {
          ...(newer ? { lastMessageAt: msg.timestamp, lastMessagePreview: preview(msg) } : {}),
          ...(msg.fromMe ? {} : { unreadCount: { increment: 1 } }),
        },
      });
      return { message, conversationId: conversation.id };
    } catch (err) {
      if (isUniqueViolation(err)) return null; // gravada em paralelo
      throw err;
    }
  });

  if (!stored) return "PROCESSED";
  if (outboundId) {
    await ctx.prisma.outboundMessage.update({ where: { id: outboundId }, data: { status: "SENT" } }).catch(() => undefined);
  }
  if (MEDIA_TYPES.has(msg.type) && !msg.fromMe) {
    await ctx.queues.media.add("download", { messageId: stored.message.id }, { jobId: `media-${stored.message.id}` });
  }
  await hooks.onMessageStored?.(ctx, { messageId: stored.message.id, conversationId: stored.conversationId, message: msg, origin });
  return "PROCESSED";
}

function preview(msg: NormalizedMessage): string {
  const labels: Record<string, string> = { IMAGE: "📷 Imagem", DOCUMENT: "📄 Documento", AUDIO: "🎤 Áudio", VIDEO: "🎬 Vídeo", STICKER: "Figurinha", LOCATION: "📍 Localização", CONTACT: "👤 Contato" };
  const text = msg.body ?? labels[msg.type] ?? "Mensagem";
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

async function handleMessageUpdate(ctx: AppContext, instanceId: string, rawData: unknown): Promise<ProcessResult> {
  const parsed = messageUpdateSchema.safeParse(rawData);
  if (!parsed.success) return "IGNORED";
  const next = mapMessageStatus(parsed.data.status);
  if (!next) return "IGNORED";
  const message = await ctx.prisma.message.findUnique({ where: { instanceId_waMessageId: { instanceId, waMessageId: parsed.data.keyId } } });
  if (!message) return "IGNORED";
  if (isStatusAdvance(message.status, next)) {
    await ctx.prisma.message.update({ where: { id: message.id }, data: { status: next } });
  }
  return "PROCESSED";
}

async function handleConnection(ctx: AppContext, instanceId: string, rawData: unknown): Promise<ProcessResult> {
  const parsed = connectionUpdateSchema.safeParse(rawData);
  if (!parsed.success) return "IGNORED";
  const status = mapConnectionState(parsed.data.state, parsed.data.statusReason);
  const phone = parsed.data.wuid ? parsed.data.wuid.split("@")[0]?.split(":")[0] : undefined;
  // Sem internet a Evolution tenta reconectar sem parar e repete "connecting" dezenas de vezes por
  // minuto: só registramos MUDANÇAS de estado. O updateMany condicional é atômico, então eventos
  // processados em paralelo não geram registros duplicados.
  const changed = await ctx.prisma.whatsappInstance.updateMany({
    where: { id: instanceId, connectionStatus: { not: status } },
    data: { connectionStatus: status, ...(status === "OPEN" ? { lastConnectedAt: new Date() } : {}) },
  });
  if (status === "OPEN" && phone && /^\d{8,15}$/.test(phone)) {
    await ctx.prisma.whatsappInstance.update({ where: { id: instanceId }, data: { phoneNumber: `+${phone}` } });
  }
  if (changed.count > 0) {
    await ctx.prisma.instanceConnectionLog.create({
      data: {
        id: newId(),
        instanceId,
        status,
        reason: parsed.data.statusReason !== undefined ? `statusReason=${parsed.data.statusReason}` : parsed.data.state,
      },
    });
  }
  if (status === "OPEN") await ctx.redis.del(qrKey(instanceId));
  return "PROCESSED";
}

async function handleQrcode(ctx: AppContext, instanceId: string, rawData: unknown): Promise<ProcessResult> {
  const parsed = qrcodeUpdateSchema.safeParse(rawData);
  const qr = parsed.success ? parsed.data.qrcode : undefined;
  if (!qr?.base64 && !qr?.code) {
    // limite de QR Codes atingido: a Evolution pede novo login
    await ctx.prisma.instanceConnectionLog.create({ data: { id: newId(), instanceId, status: "CLOSE", reason: "limite de QR Code atingido" } });
    await ctx.prisma.whatsappInstance.update({ where: { id: instanceId }, data: { connectionStatus: "CLOSE" } });
    return "PROCESSED";
  }
  await ctx.redis.set(qrKey(instanceId), JSON.stringify({ base64: qr.base64 ?? null, code: qr.code ?? null, pairingCode: qr.pairingCode ?? null, at: new Date().toISOString() }), "EX", 60);
  const current = await ctx.prisma.whatsappInstance.findUnique({ where: { id: instanceId }, select: { connectionStatus: true } });
  if (current?.connectionStatus !== "QRCODE") {
    await ctx.prisma.$transaction([
      ctx.prisma.whatsappInstance.update({ where: { id: instanceId }, data: { connectionStatus: "QRCODE" } }),
      ctx.prisma.instanceConnectionLog.create({ data: { id: newId(), instanceId, status: "QRCODE", reason: "QR Code gerado" } }),
    ]);
  }
  return "PROCESSED";
}
