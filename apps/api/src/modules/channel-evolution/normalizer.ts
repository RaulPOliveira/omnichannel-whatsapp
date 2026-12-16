import { sha256 } from "../../core/crypto.js";
import { parseJid, type ChatKind } from "./jid.js";
import type { MessageData } from "./schemas.js";

/** "MESSAGES_UPSERT" | "messages.upsert" | "messages-upsert" -> "messages.upsert" */
export function normalizeEventName(event: string): string {
  return event.trim().toLowerCase().replace(/[_-]/g, ".");
}

export type NormalizedType =
  | "TEXT"
  | "IMAGE"
  | "DOCUMENT"
  | "AUDIO"
  | "VIDEO"
  | "STICKER"
  | "LOCATION"
  | "CONTACT"
  | "REACTION"
  | "OTHER";

const TYPE_MAP: Record<string, NormalizedType> = {
  conversation: "TEXT",
  extendedTextMessage: "TEXT",
  imageMessage: "IMAGE",
  documentMessage: "DOCUMENT",
  documentWithCaptionMessage: "DOCUMENT",
  audioMessage: "AUDIO",
  videoMessage: "VIDEO",
  ptvMessage: "VIDEO",
  stickerMessage: "STICKER",
  locationMessage: "LOCATION",
  liveLocationMessage: "LOCATION",
  contactMessage: "CONTACT",
  contactsArrayMessage: "CONTACT",
  reactionMessage: "REACTION",
};

/** Tipos que não são conteúdo de conversa (protocolo, edição, enquete etc.) */
const NON_CONTENT = new Set(["protocolMessage", "senderKeyDistributionMessage", "messageContextInfo", "pollUpdateMessage"]);

export const MEDIA_TYPES: ReadonlySet<NormalizedType> = new Set(["IMAGE", "DOCUMENT", "AUDIO", "VIDEO", "STICKER"]);

export interface NormalizedMessage {
  waMessageId: string;
  fromMe: boolean;
  remoteJid: string;
  chatKind: ChatKind;
  phoneE164: string | null;
  lid: string | null;
  pushName: string | null;
  type: NormalizedType;
  /** Texto ou legenda */
  body: string | null;
  timestamp: Date;
  quotedWaId: string | null;
  isContent: boolean;
  media: { mimeType: string | null; fileName: string | null } | null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function toDate(ts: number | string | undefined, fallback: Date): Date {
  if (ts === undefined || ts === null || ts === "") return fallback;
  const n = typeof ts === "string" ? Number(ts) : ts;
  if (!Number.isFinite(n) || n <= 0) return fallback;
  // a Evolution envia segundos; aceita milissegundos por segurança
  return new Date(n > 1e12 ? n : n * 1000);
}

export function normalizeMessage(data: MessageData, now = new Date()): NormalizedMessage {
  const message = (data.message ?? {}) as Record<string, any>;
  const rawType = data.messageType ?? Object.keys(message).find((k) => !NON_CONTENT.has(k)) ?? "unknown";
  const type = TYPE_MAP[rawType] ?? "OTHER";

  // A Evolution 2.3.8 já troca @lid pelo telefone (remoteJidAlt) quando disponível.
  const jid = parseJid(data.key.remoteJid);
  const alt = data.key.remoteJidAlt ? parseJid(data.key.remoteJidAlt) : null;
  const phoneE164 = jid.phoneE164 ?? alt?.phoneE164 ?? null;
  const lid = jid.lid ?? alt?.lid ?? null;

  const content = message[rawType] ?? {};
  let body: string | null = null;
  if (type === "TEXT") body = str(message.conversation) ?? str(message.extendedTextMessage?.text);
  else if (type === "REACTION") body = str(content.text);
  else if (type === "LOCATION") body = [content.degreesLatitude, content.degreesLongitude].every((v) => typeof v === "number") ? `${content.degreesLatitude},${content.degreesLongitude}` : null;
  else if (type === "CONTACT") body = str(content.displayName);
  else body = str(content.caption);

  const ctx = (data.contextInfo ?? content.contextInfo ?? {}) as Record<string, unknown>;

  return {
    waMessageId: data.key.id,
    fromMe: data.key.fromMe,
    remoteJid: data.key.remoteJid,
    chatKind: jid.kind === "lid" && phoneE164 ? "user" : jid.kind,
    phoneE164,
    lid,
    pushName: data.key.fromMe ? null : str(data.pushName),
    type,
    body,
    timestamp: toDate(data.messageTimestamp, now),
    quotedWaId: str(ctx.stanzaId),
    isContent: !NON_CONTENT.has(rawType) && rawType !== "unknown",
    media: MEDIA_TYPES.has(type) ? { mimeType: str(content.mimetype), fileName: str(content.fileName) } : null,
  };
}

/** Status de mensagem da Evolution (renderStatus.ts) -> nosso enum. */
export function mapMessageStatus(status: string | null | undefined): "PENDING" | "SENT" | "DELIVERED" | "READ" | "FAILED" | null {
  switch (status) {
    case "ERROR":
      return "FAILED";
    case "PENDING":
      return "PENDING";
    case "SERVER_ACK":
      return "SENT";
    case "DELIVERY_ACK":
      return "DELIVERED";
    case "READ":
    case "PLAYED":
      return "READ";
    default:
      return null;
  }
}

const STATUS_RANK = { PENDING: 0, FAILED: 0, SENT: 1, DELIVERED: 2, READ: 3 } as const;

/** Status só avança (um "entregue" atrasado não desfaz um "lido"). */
export function isStatusAdvance(current: keyof typeof STATUS_RANK, next: keyof typeof STATUS_RANK): boolean {
  if (next === "FAILED") return current === "PENDING";
  return STATUS_RANK[next] > STATUS_RANK[current];
}

/** connection.update -> status da instância. */
export function mapConnectionState(state: string, statusReason?: number): "OPEN" | "CONNECTING" | "CLOSE" | "LOGGED_OUT" {
  if (state === "open") return "OPEN";
  if (state === "connecting") return "CONNECTING";
  if (statusReason === 401) return "LOGGED_OUT";
  return "CLOSE";
}

/**
 * Chave de deduplicação de um webhook (camada 1 de idempotência).
 * Mensagens usam o ID da mensagem (estável entre reenvios). Os demais eventos usam o hash do
 * conteúdo, que é idêntico quando a Evolution repete a mesma entrega.
 */
export function webhookDedupeKey(instanceId: string, event: string, data: unknown, dateTime?: string): string {
  const d = (data ?? {}) as Record<string, any>;
  if ((event === "messages.upsert" || event === "send.message") && typeof d.key?.id === "string") {
    return `${instanceId}:${event}:${d.key.id}`;
  }
  if (event === "messages.update" && typeof d.keyId === "string") {
    return `${instanceId}:${event}:${d.keyId}:${d.status ?? ""}`;
  }
  return `${instanceId}:${event}:${sha256(JSON.stringify({ data, dateTime: dateTime ?? null }))}`;
}

/** Remove o campo apikey (token da instância) antes de gravar o payload. */
export function stripSecrets<T extends Record<string, unknown>>(envelope: T): Omit<T, "apikey"> {
  const { apikey: _ignored, ...rest } = envelope;
  return rest;
}
