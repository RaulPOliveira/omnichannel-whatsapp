import { describe, expect, it } from "vitest";
import {
  isStatusAdvance,
  mapConnectionState,
  mapMessageStatus,
  normalizeEventName,
  normalizeMessage,
  stripSecrets,
  webhookDedupeKey,
} from "../../src/modules/channel-evolution/normalizer.js";
import { messageDataSchema } from "../../src/modules/channel-evolution/schemas.js";
import { textMessageData } from "../helpers/fixtures.js";

const parse = (d: unknown) => messageDataSchema.parse(d);

describe("normalizeEventName", () => {
  it.each(["MESSAGES_UPSERT", "messages.upsert", "messages-upsert"])("%s", (name) => {
    expect(normalizeEventName(name)).toBe("messages.upsert");
  });
});

describe("normalizeMessage", () => {
  it("texto simples do cliente", () => {
    const m = normalizeMessage(parse(textMessageData({ id: "ABC", text: "Olá" })));
    expect(m).toMatchObject({ waMessageId: "ABC", fromMe: false, chatKind: "user", phoneE164: "+5511999998888", type: "TEXT", body: "Olá", isContent: true });
    expect(m.pushName).toBe("Cliente Teste");
  });

  it("extendedTextMessage e citação", () => {
    const m = normalizeMessage(
      parse({
        key: { id: "X1", remoteJid: "5511999998888@s.whatsapp.net", fromMe: false },
        messageType: "extendedTextMessage",
        message: { extendedTextMessage: { text: "respondendo", contextInfo: { stanzaId: "ORIG" } } },
        messageTimestamp: 1765900000,
      }),
    );
    expect(m.body).toBe("respondendo");
    expect(m.quotedWaId).toBe("ORIG");
    expect(m.timestamp.toISOString()).toBe(new Date(1765900000 * 1000).toISOString());
  });

  it("fromMe não guarda pushName (seria o nome do próprio número)", () => {
    const m = normalizeMessage(parse(textMessageData({ id: "A", fromMe: true })));
    expect(m.fromMe).toBe(true);
    expect(m.pushName).toBeNull();
  });

  it("imagem com legenda e metadados de mídia", () => {
    const m = normalizeMessage(
      parse({
        key: { id: "IMG1", remoteJid: "5511999998888@s.whatsapp.net", fromMe: false },
        messageType: "imageMessage",
        message: { imageMessage: { caption: "foto", mimetype: "image/jpeg" } },
        messageTimestamp: 1765900000,
      }),
    );
    expect(m.type).toBe("IMAGE");
    expect(m.body).toBe("foto");
    expect(m.media).toEqual({ mimeType: "image/jpeg", fileName: null });
  });

  it("LID com remoteJidAlt resolve o telefone", () => {
    const m = normalizeMessage(
      parse({
        key: { id: "L1", remoteJid: "999888777666555@lid", remoteJidAlt: "5511988887777@s.whatsapp.net", fromMe: false },
        message: { conversation: "oi" },
        messageType: "conversation",
      }),
    );
    expect(m.chatKind).toBe("user");
    expect(m.phoneE164).toBe("+5511988887777");
    expect(m.lid).toBe("999888777666555@lid");
  });

  it("LID sem telefone continua lid", () => {
    const m = normalizeMessage(parse({ key: { id: "L2", remoteJid: "999888777666555@lid", fromMe: false }, message: { conversation: "oi" }, messageType: "conversation" }));
    expect(m.chatKind).toBe("lid");
    expect(m.phoneE164).toBeNull();
  });

  it("protocolMessage não é conteúdo", () => {
    const m = normalizeMessage(parse({ key: { id: "P1", remoteJid: "5511999998888@s.whatsapp.net", fromMe: false }, messageType: "protocolMessage", message: { protocolMessage: {} } }));
    expect(m.isContent).toBe(false);
  });

  it("timestamp ausente usa o relógio local", () => {
    const now = new Date("2026-12-16T12:00:00Z");
    const m = normalizeMessage(parse({ key: { id: "T", remoteJid: "5511999998888@s.whatsapp.net", fromMe: false }, message: { conversation: "x" } }), now);
    expect(m.timestamp).toEqual(now);
  });
});

describe("status e conexão", () => {
  it("mapeia status da Evolution", () => {
    expect(mapMessageStatus("SERVER_ACK")).toBe("SENT");
    expect(mapMessageStatus("DELIVERY_ACK")).toBe("DELIVERED");
    expect(mapMessageStatus("READ")).toBe("READ");
    expect(mapMessageStatus("PLAYED")).toBe("READ");
    expect(mapMessageStatus("ERROR")).toBe("FAILED");
    expect(mapMessageStatus("??")).toBeNull();
  });
  it("status só avança", () => {
    expect(isStatusAdvance("SENT", "DELIVERED")).toBe(true);
    expect(isStatusAdvance("READ", "DELIVERED")).toBe(false);
    expect(isStatusAdvance("DELIVERED", "FAILED")).toBe(false);
    expect(isStatusAdvance("PENDING", "FAILED")).toBe(true);
  });
  it("estado de conexão", () => {
    expect(mapConnectionState("open")).toBe("OPEN");
    expect(mapConnectionState("connecting")).toBe("CONNECTING");
    expect(mapConnectionState("close", 401)).toBe("LOGGED_OUT");
    expect(mapConnectionState("close", 428)).toBe("CLOSE");
    expect(mapConnectionState("refused")).toBe("CLOSE");
  });
});

describe("webhookDedupeKey", () => {
  it("mensagem usa o ID (igual em reentregas, mesmo com date_time diferente)", () => {
    const d = textMessageData({ id: "M1" });
    expect(webhookDedupeKey("i", "messages.upsert", d, "a")).toBe(webhookDedupeKey("i", "messages.upsert", d, "b"));
    expect(webhookDedupeKey("i", "messages.upsert", d)).toBe("i:messages.upsert:M1");
  });
  it("upsert e send.message do mesmo ID são eventos distintos", () => {
    const d = textMessageData({ id: "M1" });
    expect(webhookDedupeKey("i", "messages.upsert", d)).not.toBe(webhookDedupeKey("i", "send.message", d));
  });
  it("update inclui o status", () => {
    expect(webhookDedupeKey("i", "messages.update", { keyId: "K", status: "READ" })).toBe("i:messages.update:K:READ");
    expect(webhookDedupeKey("i", "messages.update", { keyId: "K", status: "READ" })).not.toBe(webhookDedupeKey("i", "messages.update", { keyId: "K", status: "DELIVERY_ACK" }));
  });
  it("outros eventos usam hash do conteúdo", () => {
    const a = webhookDedupeKey("i", "connection.update", { state: "open" }, "t1");
    expect(a).toBe(webhookDedupeKey("i", "connection.update", { state: "open" }, "t1"));
    expect(a).not.toBe(webhookDedupeKey("i", "connection.update", { state: "open" }, "t2"));
  });
  it("chave isolada por número", () => {
    const d = textMessageData({ id: "M1" });
    expect(webhookDedupeKey("a", "messages.upsert", d)).not.toBe(webhookDedupeKey("b", "messages.upsert", d));
  });
});

it("stripSecrets remove o apikey", () => {
  expect(stripSecrets({ event: "x", apikey: "segredo", data: {} })).toEqual({ event: "x", data: {} });
});
