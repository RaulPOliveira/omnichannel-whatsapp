import type { FastifyInstance } from "fastify";
import { loadEnv } from "../../src/config/env.js";
import { createContext, type AppContext } from "../../src/core/context.js";
import { createLogger } from "../../src/core/logger.js";
import type { EvolutionClient, SendResult } from "../../src/modules/channel-evolution/client.js";
import { buildServer } from "../../src/http/server.js";
import { envelope } from "./fixtures.js";
import { evolutionJwt } from "./jwt.js";

export const ADMIN_TOKEN = "t".repeat(48);

/**
 * Evolution falsa: registra as chamadas e devolve respostas no formato da API 2.3.8.
 * Testes de integração não falam com o WhatsApp.
 */
export class FakeEvolution {
  calls: { method: string; args: unknown[] }[] = [];
  sendImpl: (instance: string, body: unknown) => Promise<SendResult> = async (_i, body) => ({
    key: { id: `SENT-${this.calls.length}`, remoteJid: `${(body as { number: string }).number}@s.whatsapp.net`, fromMe: true },
    status: "PENDING",
  });

  private record(method: string, ...args: unknown[]) {
    this.calls.push({ method, args });
  }
  async createInstance(name: string) {
    this.record("createInstance", name);
    return { instance: { instanceName: name, instanceId: crypto.randomUUID(), status: "created" } };
  }
  async setWebhook(name: string, url: string, jwtKey: string) {
    this.record("setWebhook", name, url, jwtKey);
    return {};
  }
  async connect(name: string) {
    this.record("connect", name);
    return { base64: "data:image/png;base64,AAA", code: "2@abc", pairingCode: null };
  }
  async connectionState(name: string) {
    this.record("connectionState", name);
    return { instance: { instanceName: name, state: "open" } };
  }
  async deleteInstance(name: string) {
    this.record("deleteInstance", name);
    return {};
  }
  async logout(name: string) {
    this.record("logout", name);
    return {};
  }
  async restart(name: string) {
    this.record("restart", name);
    return {};
  }
  async sendText(name: string, body: unknown) {
    this.record("sendText", name, body);
    return this.sendImpl(name, body);
  }
  async sendMedia(name: string, body: unknown) {
    this.record("sendMedia", name, body);
    return this.sendImpl(name, body);
  }
  async sendWhatsAppAudio(name: string, body: unknown) {
    this.record("sendWhatsAppAudio", name, body);
    return this.sendImpl(name, body);
  }
  async getBase64FromMediaMessage(name: string, id: string) {
    this.record("getBase64FromMediaMessage", name, id);
    return { mimetype: "image/jpeg", base64: Buffer.from("imagem-falsa").toString("base64") };
  }
}

export interface Harness {
  ctx: AppContext;
  app: FastifyInstance;
  evolution: FakeEvolution;
  reset(): Promise<void>;
  close(): Promise<void>;
}

export async function createHarness(): Promise<Harness> {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  const redisUrl = process.env.TEST_REDIS_URL;
  if (!databaseUrl || !redisUrl) throw new Error("Defina TEST_DATABASE_URL e TEST_REDIS_URL para os testes de integração");
  const env = loadEnv({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    EVOLUTION_BASE_URL: "http://evolution.invalid:8080",
    EVOLUTION_API_KEY: "fake-evolution-key-0000",
    APP_ENCRYPTION_KEY: "c".repeat(64),
    ADMIN_API_TOKEN: ADMIN_TOKEN,
    MEDIA_DIR: process.env.TEST_MEDIA_DIR ?? "/tmp/omni-test-media",
  });
  const evolution = new FakeEvolution();
  const ctx = createContext(env, { evolution: evolution as unknown as EvolutionClient, logger: createLogger("silent") });
  const app = await buildServer(ctx);
  await app.ready();

  return {
    ctx,
    app,
    evolution,
    async reset() {
      const tables = await ctx.prisma.$queryRaw<{ tablename: string }[]>`
        SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
      await ctx.prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
      await ctx.redis.flushdb();
      evolution.calls = [];
    },
    async close() {
      await app.close();
      await ctx.close();
    },
  };
}

/** Cria um número pela API (como o painel faria) e devolve o segredo do webhook. */
export async function createInstance(h: Harness, opts: { open?: boolean } = {}) {
  const res = await h.app.inject({ method: "POST", url: "/v1/instances", headers: { authorization: `Bearer ${ADMIN_TOKEN}` }, payload: { name: "Comercial" } });
  if (res.statusCode !== 201) throw new Error(`criação falhou: ${res.statusCode} ${res.body}`);
  const created = res.json() as { id: string; evolutionName: string };
  const row = await h.ctx.prisma.whatsappInstance.findUniqueOrThrow({ where: { id: created.id } });
  if (opts.open) await h.ctx.prisma.whatsappInstance.update({ where: { id: created.id }, data: { connectionStatus: "OPEN" } });
  return { id: created.id, evolutionName: created.evolutionName, secret: h.ctx.cipher.decrypt(row.webhookSecretEnc) };
}

/** Entrega um webhook exatamente como a Evolution (corpo + Authorization: Bearer <JWT>). */
export async function deliver(h: Harness, inst: { id: string; evolutionName: string; secret: string }, event: string, data: unknown, opts: { secret?: string; instanceName?: string } = {}) {
  const token = await evolutionJwt(opts.secret ?? inst.secret);
  return h.app.inject({
    method: "POST",
    url: `/webhooks/evolution/${inst.id}`,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    payload: envelope(opts.instanceName ?? inst.evolutionName, event, data),
  });
}

/** Processa todos os eventos pendentes, como o worker faria. */
export async function drainEvents(h: Harness) {
  const { processWebhookEvent } = await import("../../src/modules/channel-evolution/processor.js");
  const pending = await h.ctx.prisma.webhookEvent.findMany({ where: { status: "RECEIVED" }, orderBy: { id: "asc" } });
  const results = [];
  for (const e of pending) results.push(await processWebhookEvent(h.ctx, e.id));
  return results;
}
