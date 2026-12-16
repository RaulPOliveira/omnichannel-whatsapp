import { z } from "zod";

/** Envelope de todo webhook da Evolution API 2.3.8 (webhook.controller.ts). */
export const webhookEnvelopeSchema = z
  .object({
    event: z.string().min(1),
    instance: z.string().min(1),
    data: z.unknown(),
    destination: z.string().optional(),
    date_time: z.string().optional(),
    sender: z.string().optional(),
    server_url: z.string().optional(),
    apikey: z.string().nullable().optional(),
  })
  .passthrough();

export type WebhookEnvelope = z.infer<typeof webhookEnvelopeSchema>;

export const messageKeySchema = z
  .object({
    id: z.string().min(1),
    remoteJid: z.string().min(1),
    fromMe: z.boolean(),
    participant: z.string().nullable().optional(),
    remoteJidAlt: z.string().nullable().optional(),
  })
  .passthrough();

/** data de messages.upsert / send.message (prepareMessage da Evolution). */
export const messageDataSchema = z
  .object({
    key: messageKeySchema,
    pushName: z.string().nullable().optional(),
    status: z.string().nullable().optional(),
    message: z.record(z.string(), z.unknown()).nullable().optional(),
    contextInfo: z.record(z.string(), z.unknown()).nullable().optional(),
    messageType: z.string().optional(),
    messageTimestamp: z.union([z.number(), z.string()]).optional(),
  })
  .passthrough();

export type MessageData = z.infer<typeof messageDataSchema>;

/** data de messages.update. */
export const messageUpdateSchema = z
  .object({
    keyId: z.string().min(1),
    remoteJid: z.string().optional(),
    fromMe: z.boolean().optional(),
    status: z.string().optional(),
  })
  .passthrough();

/** data de connection.update. */
export const connectionUpdateSchema = z
  .object({
    state: z.string(),
    statusReason: z.number().optional(),
    wuid: z.string().optional(),
  })
  .passthrough();

/** data de qrcode.updated. */
export const qrcodeUpdateSchema = z
  .object({
    qrcode: z
      .object({
        base64: z.string().optional(),
        code: z.string().optional(),
        pairingCode: z.string().nullable().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();
