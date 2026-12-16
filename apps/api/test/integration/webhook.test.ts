import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { qrKey } from "../../src/modules/channel-evolution/processor.js";
import { textMessageData } from "../helpers/fixtures.js";
import { createHarness, createInstance, deliver, drainEvents, type Harness } from "../helpers/harness.js";

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

describe("webhook da Evolution: autenticação", () => {
  it("número desconhecido -> 404", async () => {
    const inst = await createInstance(h);
    const res = await deliver(h, { ...inst, id: "0193f0a0-0000-7000-8000-000000000000" }, "messages.upsert", textMessageData({ id: "A" }));
    expect(res.statusCode).toBe(404);
  });

  it("JWT assinado com outro segredo -> 401 e nada gravado", async () => {
    const inst = await createInstance(h);
    const res = await deliver(h, inst, "messages.upsert", textMessageData({ id: "A" }), { secret: "x".repeat(64) });
    expect(res.statusCode).toBe(401);
    expect(await h.ctx.prisma.webhookEvent.count()).toBe(0);
  });

  it("sem Authorization -> 401", async () => {
    const inst = await createInstance(h);
    const res = await h.app.inject({ method: "POST", url: `/webhooks/evolution/${inst.id}`, payload: { event: "messages.upsert", instance: inst.evolutionName, data: {} } });
    expect(res.statusCode).toBe(401);
  });

  it("JWT válido mas de outra instância (nome não confere) -> 401", async () => {
    const inst = await createInstance(h);
    const res = await deliver(h, inst, "messages.upsert", textMessageData({ id: "A" }), { instanceName: "omni-outra" });
    expect(res.statusCode).toBe(401);
  });

  it("o apikey do corpo nunca é gravado", async () => {
    const inst = await createInstance(h);
    await deliver(h, inst, "messages.upsert", textMessageData({ id: "A" }));
    const evt = await h.ctx.prisma.webhookEvent.findFirstOrThrow();
    expect(JSON.stringify(evt.payload)).not.toContain("TOKEN-DA-INSTANCIA");
  });

  it("criar o número configura o webhook com URL interna e jwt_key próprio", async () => {
    const inst = await createInstance(h);
    const call = h.evolution.calls.find((c) => c.method === "setWebhook");
    expect(call?.args[1]).toBe(`http://api:3001/webhooks/evolution/${inst.id}`);
    expect(call?.args[2]).toBe(inst.secret);
    const listed = await h.app.inject({ method: "GET", url: `/v1/instances/${inst.id}`, headers: { authorization: `Bearer ${"t".repeat(48)}` } });
    expect(listed.body).not.toContain(inst.secret);
    expect(listed.json()).not.toHaveProperty("webhookSecretEnc");
  });

  it("rotas administrativas exigem token", async () => {
    const res = await h.app.inject({ method: "GET", url: "/v1/instances" });
    expect(res.statusCode).toBe(401);
  });
});

describe("idempotência", () => {
  it("o mesmo webhook 10 vezes = 1 evento, 1 mensagem, 1 contato, 1 conversa", async () => {
    const inst = await createInstance(h);
    const data = textMessageData({ id: "3EB0DUPLICADO", text: "Quero um orçamento" });
    const responses = await Promise.all(Array.from({ length: 10 }, () => deliver(h, inst, "messages.upsert", data)));
    expect(responses.every((r) => r.statusCode === 200)).toBe(true);
    expect(responses.filter((r) => r.json().duplicate === true)).toHaveLength(9);

    await drainEvents(h);
    // processar de novo o mesmo evento também não duplica
    const evt = await h.ctx.prisma.webhookEvent.findFirstOrThrow();
    const { processWebhookEvent } = await import("../../src/modules/channel-evolution/processor.js");
    expect(await processWebhookEvent(h.ctx, evt.id)).toBe("SKIPPED");

    expect(await h.ctx.prisma.webhookEvent.count()).toBe(1);
    expect(await h.ctx.prisma.message.count()).toBe(1);
    expect(await h.ctx.prisma.contact.count()).toBe(1);
    expect(await h.ctx.prisma.conversation.count()).toBe(1);
    const conv = await h.ctx.prisma.conversation.findFirstOrThrow();
    expect(conv.unreadCount).toBe(1);
    expect(conv.lastMessagePreview).toBe("Quero um orçamento");
  });

  it("o mesmo evento em eventos distintos (upsert + reprocessamento) não duplica a mensagem", async () => {
    const inst = await createInstance(h);
    const data = textMessageData({ id: "3EB0X" });
    await deliver(h, inst, "messages.upsert", data);
    await drainEvents(h);
    // a Evolution também pode mandar send.message para o mesmo ID
    await deliver(h, inst, "send.message", { ...data, key: { ...data.key } });
    await drainEvents(h);
    expect(await h.ctx.prisma.message.count()).toBe(1);
  });

  it("duas mensagens diferentes do mesmo cliente ficam na mesma conversa", async () => {
    const inst = await createInstance(h);
    await deliver(h, inst, "messages.upsert", textMessageData({ id: "M1", text: "oi" }));
    await deliver(h, inst, "messages.upsert", textMessageData({ id: "M2", text: "tudo bem?" }));
    await drainEvents(h);
    expect(await h.ctx.prisma.message.count()).toBe(2);
    expect(await h.ctx.prisma.conversation.count()).toBe(1);
    expect((await h.ctx.prisma.conversation.findFirstOrThrow()).unreadCount).toBe(2);
  });
});

describe("classificação das mensagens", () => {
  it("mensagem do cliente: CLIENTE, INBOUND, contato com nome", async () => {
    const inst = await createInstance(h);
    await deliver(h, inst, "messages.upsert", textMessageData({ id: "C1" }));
    await drainEvents(h);
    const msg = await h.ctx.prisma.message.findFirstOrThrow();
    expect(msg).toMatchObject({ fromMe: false, origin: "CLIENTE", direction: "INBOUND", body: "Olá, quero informações" });
    const contact = await h.ctx.prisma.contact.findFirstOrThrow();
    expect(contact).toMatchObject({ phoneE164: "+5511999998888", pushName: "Cliente Teste" });
  });

  it("fromMe digitado no celular: ATENDENTE_CELULAR, não conta como não lida", async () => {
    const inst = await createInstance(h);
    await deliver(h, inst, "messages.upsert", textMessageData({ id: "C1" }));
    await deliver(h, inst, "messages.upsert", textMessageData({ id: "P1", fromMe: true, text: "Já te respondo" }));
    await drainEvents(h);
    const mine = await h.ctx.prisma.message.findFirstOrThrow({ where: { waMessageId: "P1" } });
    expect(mine).toMatchObject({ fromMe: true, origin: "ATENDENTE_CELULAR", direction: "OUTBOUND" });
    expect((await h.ctx.prisma.conversation.findFirstOrThrow()).unreadCount).toBe(1);
    // nenhum envio foi feito em resposta
    expect(h.evolution.calls.filter((c) => c.method.startsWith("send"))).toHaveLength(0);
  });

  it("grupo é ignorado", async () => {
    const inst = await createInstance(h);
    await deliver(h, inst, "messages.upsert", textMessageData({ id: "G1", jid: "120363000000000000@g.us" }));
    expect(await drainEvents(h)).toEqual(["IGNORED"]);
    expect(await h.ctx.prisma.message.count()).toBe(0);
  });

  it("status@broadcast é ignorado", async () => {
    const inst = await createInstance(h);
    await deliver(h, inst, "messages.upsert", textMessageData({ id: "S1", jid: "status@broadcast" }));
    expect(await drainEvents(h)).toEqual(["IGNORED"]);
  });

  it("cliente só com LID vira contato pelo LID e depois é unificado pelo telefone", async () => {
    const inst = await createInstance(h);
    await deliver(h, inst, "messages.upsert", textMessageData({ id: "L1", jid: "999888777666555@lid" }));
    await drainEvents(h);
    let contact = await h.ctx.prisma.contact.findFirstOrThrow();
    expect(contact).toMatchObject({ waLid: "999888777666555@lid", phoneE164: null });

    await deliver(h, inst, "messages.upsert", textMessageData({ id: "L2", jid: "999888777666555@lid", jidAlt: "5511977776666@s.whatsapp.net" }));
    await drainEvents(h);
    expect(await h.ctx.prisma.contact.count()).toBe(1);
    contact = await h.ctx.prisma.contact.findFirstOrThrow();
    expect(contact.phoneE164).toBe("+5511977776666");
  });

  it("evento não tratado é gravado como IGNORED e não vai para a fila", async () => {
    const inst = await createInstance(h);
    const res = await deliver(h, inst, "presence.update", { id: "x", presences: {} });
    expect(res.statusCode).toBe(200);
    expect((await h.ctx.prisma.webhookEvent.findFirstOrThrow()).status).toBe("IGNORED");
  });
});

describe("status e conexão", () => {
  it("messages.update avança o status e nunca regride", async () => {
    const inst = await createInstance(h);
    await deliver(h, inst, "messages.upsert", textMessageData({ id: "P1", fromMe: true }));
    await drainEvents(h);
    await deliver(h, inst, "messages.update", { keyId: "P1", remoteJid: "5511999998888@s.whatsapp.net", fromMe: true, status: "READ", instanceId: "x" });
    await deliver(h, inst, "messages.update", { keyId: "P1", remoteJid: "5511999998888@s.whatsapp.net", fromMe: true, status: "DELIVERY_ACK", instanceId: "x" });
    await drainEvents(h);
    expect((await h.ctx.prisma.message.findFirstOrThrow()).status).toBe("READ");
  });

  it("qrcode.updated guarda o QR no Redis e connection.update open o remove", async () => {
    const inst = await createInstance(h);
    await deliver(h, inst, "qrcode.updated", { qrcode: { instance: inst.evolutionName, pairingCode: null, code: "2@abc", base64: "data:image/png;base64,QQ" } });
    await drainEvents(h);
    expect(await h.ctx.redis.get(qrKey(inst.id))).toContain("data:image/png;base64,QQ");
    expect((await h.ctx.prisma.whatsappInstance.findUniqueOrThrow({ where: { id: inst.id } })).connectionStatus).toBe("QRCODE");

    const qr = await h.app.inject({ method: "GET", url: `/v1/instances/${inst.id}/qrcode`, headers: { authorization: `Bearer ${"t".repeat(48)}` } });
    expect(qr.json()).toMatchObject({ source: "webhook", base64: "data:image/png;base64,QQ" });

    await deliver(h, inst, "connection.update", { instance: inst.evolutionName, wuid: "5511900001111@s.whatsapp.net", state: "open", statusReason: 200 });
    await drainEvents(h);
    const row = await h.ctx.prisma.whatsappInstance.findUniqueOrThrow({ where: { id: inst.id } });
    expect(row).toMatchObject({ connectionStatus: "OPEN", phoneNumber: "+5511900001111" });
    expect(await h.ctx.redis.get(qrKey(inst.id))).toBeNull();
    expect(await h.ctx.prisma.instanceConnectionLog.count({ where: { instanceId: inst.id } })).toBeGreaterThanOrEqual(3);
  });

  it("desconexão com 401 marca LOGGED_OUT", async () => {
    const inst = await createInstance(h);
    await deliver(h, inst, "connection.update", { instance: inst.evolutionName, state: "close", statusReason: 401 });
    await drainEvents(h);
    expect((await h.ctx.prisma.whatsappInstance.findUniqueOrThrow({ where: { id: inst.id } })).connectionStatus).toBe("LOGGED_OUT");
  });
});

describe("histórico de conexão", () => {
  it("'connecting' repetido (Evolution sem internet) gera um único registro", async () => {
    const inst = await createInstance(h);
    for (let i = 0; i < 20; i++) {
      await deliver(h, inst, "connection.update", { instance: inst.evolutionName, state: "connecting", statusReason: 200, n: i });
    }
    // processados em paralelo, como no worker (concorrência 4)
    const { processWebhookEvent } = await import("../../src/modules/channel-evolution/processor.js");
    const pending = await h.ctx.prisma.webhookEvent.findMany({ where: { status: "RECEIVED" } });
    await Promise.all(pending.map((e) => processWebhookEvent(h.ctx, e.id)));
    const logs = await h.ctx.prisma.instanceConnectionLog.findMany({ where: { instanceId: inst.id, status: "CONNECTING" } });
    expect(logs).toHaveLength(1);
  });
});
