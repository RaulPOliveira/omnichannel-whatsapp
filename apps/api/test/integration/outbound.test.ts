import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EvolutionError } from "../../src/modules/channel-evolution/client.js";
import { enqueueOutbound } from "../../src/modules/messaging/service.js";
import { sendOutbound } from "../../src/modules/messaging/outbound.worker.js";
import { textMessageData } from "../helpers/fixtures.js";
import { ADMIN_TOKEN, createHarness, createInstance, deliver, drainEvents, type Harness } from "../helpers/harness.js";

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

const auth = { authorization: `Bearer ${ADMIN_TOKEN}` };

/** Número conectado + conversa com uma mensagem do cliente. */
async function conversationWithCustomer() {
  const inst = await createInstance(h, { open: true });
  await deliver(h, inst, "messages.upsert", textMessageData({ id: "CLIENTE-1" }));
  await drainEvents(h);
  const conversation = await h.ctx.prisma.conversation.findFirstOrThrow();
  const trigger = await h.ctx.prisma.message.findFirstOrThrow();
  return { inst, conversation, trigger };
}

describe("porta de saída", () => {
  it("bloqueia envio em conversa em que o cliente nunca escreveu", async () => {
    const inst = await createInstance(h, { open: true });
    // só existe uma mensagem fromMe (digitada no celular)
    await deliver(h, inst, "messages.upsert", textMessageData({ id: "P1", fromMe: true }));
    await drainEvents(h);
    const conv = await h.ctx.prisma.conversation.findFirstOrThrow();
    const res = await h.app.inject({ method: "POST", url: `/v1/conversations/${conv.id}/messages`, headers: { ...auth, "idempotency-key": "chave-0001" }, payload: { type: "text", text: "Olá" } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("CONVERSA_NAO_INICIADA_PELO_CLIENTE");
    expect(await h.ctx.prisma.outboundMessage.count()).toBe(0);
  });

  it("exige Idempotency-Key", async () => {
    const { conversation } = await conversationWithCustomer();
    const res = await h.app.inject({ method: "POST", url: `/v1/conversations/${conversation.id}/messages`, headers: auth, payload: { type: "text", text: "Olá" } });
    expect(res.statusCode).toBe(400);
  });

  it("número desconectado -> 409", async () => {
    const { conversation, inst } = await conversationWithCustomer();
    await h.ctx.prisma.whatsappInstance.update({ where: { id: inst.id }, data: { connectionStatus: "CLOSE" } });
    const res = await h.app.inject({ method: "POST", url: `/v1/conversations/${conversation.id}/messages`, headers: { ...auth, "idempotency-key": "chave-0002" }, payload: { type: "text", text: "Olá" } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("NUMERO_DESCONECTADO");
  });

  it("mesma Idempotency-Key repetida = um único envio", async () => {
    const { conversation } = await conversationWithCustomer();
    const send = () => h.app.inject({ method: "POST", url: `/v1/conversations/${conversation.id}/messages`, headers: { ...auth, "idempotency-key": "clique-duplo-123" }, payload: { type: "text", text: "Bom dia!" } });
    const results = await Promise.all([send(), send(), send()]);
    const ids = new Set(results.map((r) => r.json().id));
    expect(ids.size).toBe(1);
    expect(results.filter((r) => r.statusCode === 202)).toHaveLength(1);
    expect(await h.ctx.prisma.outboundMessage.count()).toBe(1);
  });

  it("BOT sem gatilho ou com gatilho fromMe é bloqueado", async () => {
    const { conversation } = await conversationWithCustomer();
    await expect(enqueueOutbound(h.ctx, { conversationId: conversation.id, origin: "BOT", idempotencyKey: "bot-1", payload: { type: "text", text: "oi" } })).rejects.toMatchObject({ code: "SEM_GATILHO" });

    const mine = await h.ctx.prisma.message.create({
      data: { id: crypto.randomUUID(), instanceId: conversation.instanceId, conversationId: conversation.id, waMessageId: "ME-1", fromMe: true, direction: "OUTBOUND", origin: "ATENDENTE_CELULAR", type: "TEXT", body: "x", waTimestamp: new Date(), status: "SENT" },
    });
    await expect(enqueueOutbound(h.ctx, { conversationId: conversation.id, origin: "BOT", idempotencyKey: "bot-2", payload: { type: "text", text: "oi" }, triggerMessageId: mine.id })).rejects.toMatchObject({ code: "GATILHO_FROM_ME" });
  });
});

describe("worker de envio", () => {
  it("envia, grava SENT e cria a mensagem; o eco do webhook é reconhecido como do painel", async () => {
    const { conversation } = await conversationWithCustomer();
    h.evolution.sendImpl = async () => ({ key: { id: "3EB0ENVIADO", remoteJid: "5511999998888@s.whatsapp.net", fromMe: true }, status: "PENDING" });
    const { outbound } = await enqueueOutbound(h.ctx, { conversationId: conversation.id, origin: "ATENDENTE_PAINEL", idempotencyKey: "k-1", payload: { type: "text", text: "Segue o orçamento" } });

    expect(await sendOutbound(h.ctx, outbound.id)).toBe("SENT");
    expect(await sendOutbound(h.ctx, outbound.id)).toBe("SKIPPED"); // repetir o job não reenvia
    const sends = h.evolution.calls.filter((c) => c.method === "sendText");
    expect(sends).toHaveLength(1);
    expect(sends[0]?.args[1]).toEqual({ number: "5511999998888", text: "Segue o orçamento" }); // atendente: sem atraso artificial

    const row = await h.ctx.prisma.outboundMessage.findUniqueOrThrow({ where: { id: outbound.id } });
    expect(row).toMatchObject({ status: "SENT", waMessageId: "3EB0ENVIADO", attempts: 1 });

    // eco: a Evolution manda messages.upsert fromMe com o mesmo ID
    await deliver(h, await instanceOf(conversation.instanceId), "messages.upsert", textMessageData({ id: "3EB0ENVIADO", fromMe: true, text: "Segue o orçamento" }));
    await drainEvents(h);
    const msgs = await h.ctx.prisma.message.findMany({ where: { waMessageId: "3EB0ENVIADO" } });
    expect(msgs).toHaveLength(1);
    expect(msgs[0]?.origin).toBe("ATENDENTE_PAINEL");
  });

  it("eco que chega antes da resposta do envio espera e é classificado corretamente", async () => {
    const { conversation, inst } = await conversationWithCustomer();
    const { outbound } = await enqueueOutbound(h.ctx, { conversationId: conversation.id, origin: "ATENDENTE_PAINEL", idempotencyKey: "k-race", payload: { type: "text", text: "oi" } });
    await h.ctx.prisma.outboundMessage.update({ where: { id: outbound.id }, data: { status: "SENDING" } });

    await deliver(h, inst, "messages.upsert", textMessageData({ id: "ECO-ANTES", fromMe: true, text: "oi" }));
    await expect(drainEvents(h)).rejects.toThrow(/aguardando/);
    const evt = await h.ctx.prisma.webhookEvent.findFirstOrThrow({ where: { dedupeKey: { contains: "ECO-ANTES" } } });
    expect(evt.status).toBe("RECEIVED"); // continua pendente para nova tentativa

    await h.ctx.prisma.outboundMessage.update({ where: { id: outbound.id }, data: { status: "SENT", waMessageId: "ECO-ANTES" } });
    await drainEvents(h);
    expect((await h.ctx.prisma.message.findFirstOrThrow({ where: { waMessageId: "ECO-ANTES" } })).origin).toBe("ATENDENTE_PAINEL");
  });

  it("BOT recebe atraso humanizado no envio", async () => {
    const { conversation, trigger } = await conversationWithCustomer();
    const { outbound } = await enqueueOutbound(h.ctx, { conversationId: conversation.id, origin: "BOT", idempotencyKey: "bot-ok", payload: { type: "text", text: "Olá! Como posso ajudar?" }, triggerMessageId: trigger.id });
    await sendOutbound(h.ctx, outbound.id);
    const body = h.evolution.calls.find((c) => c.method === "sendText")?.args[1] as { delay: number };
    expect(body.delay).toBeGreaterThanOrEqual(1200);
    expect(body.delay).toBeLessThanOrEqual(8000);
  });

  it("Evolution fora do ar (conexão recusada): volta para a fila", async () => {
    const { conversation } = await conversationWithCustomer();
    h.evolution.sendImpl = async () => {
      throw new EvolutionError("ECONNREFUSED", 0, null, false);
    };
    const { outbound } = await enqueueOutbound(h.ctx, { conversationId: conversation.id, origin: "ATENDENTE_PAINEL", idempotencyKey: "k-down", payload: { type: "text", text: "oi" } });
    await expect(sendOutbound(h.ctx, outbound.id)).rejects.toThrow();
    expect((await h.ctx.prisma.outboundMessage.findUniqueOrThrow({ where: { id: outbound.id } })).status).toBe("QUEUED");
  });

  it("timeout: falha sem repetir (evita mensagem duplicada)", async () => {
    const { conversation } = await conversationWithCustomer();
    h.evolution.sendImpl = async () => {
      throw new EvolutionError("timeout", 0, null, true);
    };
    const { outbound } = await enqueueOutbound(h.ctx, { conversationId: conversation.id, origin: "ATENDENTE_PAINEL", idempotencyKey: "k-timeout", payload: { type: "text", text: "oi" } });
    await expect(sendOutbound(h.ctx, outbound.id)).rejects.toThrow();
    const row = await h.ctx.prisma.outboundMessage.findUniqueOrThrow({ where: { id: outbound.id } });
    expect(row.status).toBe("FAILED");
    expect(row.lastError).toContain("resultado incerto");
    expect(await sendOutbound(h.ctx, outbound.id)).toBe("SKIPPED");
  });
});

async function instanceOf(id: string) {
  const row = await h.ctx.prisma.whatsappInstance.findUniqueOrThrow({ where: { id } });
  return { id: row.id, evolutionName: row.evolutionName, secret: h.ctx.cipher.decrypt(row.webhookSecretEnc) };
}
