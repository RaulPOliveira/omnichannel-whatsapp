import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../core/context.js";
import { randomSecret } from "../../core/crypto.js";
import { AppError, notFound } from "../../core/errors.js";
import { newId } from "../../core/ids.js";
import { EvolutionError } from "../channel-evolution/client.js";
import { mapConnectionState } from "../channel-evolution/normalizer.js";
import { qrKey } from "../channel-evolution/processor.js";

const createSchema = z.object({
  name: z.string().trim().min(2).max(80),
  departmentId: z.string().uuid().nullable().optional(),
});

const updateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  departmentId: z.string().uuid().nullable().optional(),
  botEnabled: z.boolean().optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
});

/** Campos seguros para devolver ao painel (nunca o segredo do webhook). */
const publicSelect = {
  id: true,
  name: true,
  evolutionName: true,
  phoneNumber: true,
  departmentId: true,
  connectionStatus: true,
  botEnabled: true,
  settings: true,
  lastConnectedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

function evolutionFailure(err: unknown): never {
  if (err instanceof EvolutionError) {
    throw new AppError(502, "EVOLUTION_FALHOU", `A Evolution API não concluiu a operação (${err.status || "sem resposta"}).`, err.body);
  }
  throw err;
}

export async function registerInstanceRoutes(app: FastifyInstance, ctx: AppContext) {
  const load = async (id: string) => {
    const instance = await ctx.prisma.whatsappInstance.findFirst({ where: { id, deletedAt: null } });
    if (!instance) throw notFound("Número de WhatsApp");
    return instance;
  };
  const webhookUrl = (id: string) => `${ctx.env.WEBHOOK_BASE_URL}/webhooks/evolution/${id}`;

  app.get("/instances", async () =>
    ctx.prisma.whatsappInstance.findMany({ where: { deletedAt: null }, select: publicSelect, orderBy: { createdAt: "asc" } }),
  );

  app.get<{ Params: { id: string } }>("/instances/:id", async (req) => {
    await load(req.params.id);
    return ctx.prisma.whatsappInstance.findUniqueOrThrow({ where: { id: req.params.id }, select: publicSelect });
  });

  /** Cria o número: registro local + instância na Evolution + webhook assinado (jwt_key próprio). */
  app.post("/instances", async (req, reply) => {
    const body = createSchema.parse(req.body);
    const id = newId();
    const evolutionName = `omni-${id.slice(-12)}`;
    const secret = randomSecret();
    await ctx.prisma.whatsappInstance.create({
      data: {
        id,
        name: body.name,
        evolutionName,
        departmentId: body.departmentId ?? null,
        webhookSecretEnc: ctx.cipher.encrypt(secret),
      },
    });
    try {
      const created = await ctx.evolution.createInstance(evolutionName);
      await ctx.evolution.setWebhook(evolutionName, webhookUrl(id), secret);
      await ctx.prisma.whatsappInstance.update({ where: { id }, data: { evolutionId: created.instance.instanceId } });
      await ctx.prisma.instanceConnectionLog.create({ data: { id: newId(), instanceId: id, status: "CREATED", reason: "instância criada" } });
    } catch (err) {
      await ctx.evolution.deleteInstance(evolutionName).catch(() => undefined);
      await ctx.prisma.whatsappInstance.delete({ where: { id } });
      evolutionFailure(err);
    }
    reply.code(201);
    return ctx.prisma.whatsappInstance.findUniqueOrThrow({ where: { id }, select: publicSelect });
  });

  app.patch<{ Params: { id: string } }>("/instances/:id", async (req) => {
    await load(req.params.id);
    const body = updateSchema.parse(req.body);
    return ctx.prisma.whatsappInstance.update({
      where: { id: req.params.id },
      data: { ...body, ...(body.settings ? { settings: body.settings as object } : {}) },
      select: publicSelect,
    });
  });

  /** Inicia a conexão e devolve o QR Code (data URL) para leitura no celular. */
  app.get<{ Params: { id: string } }>("/instances/:id/qrcode", async (req) => {
    const instance = await load(req.params.id);
    const cached = await ctx.redis.get(qrKey(instance.id));
    if (cached) return { source: "webhook", ...JSON.parse(cached) };
    const result = await ctx.evolution.connect(instance.evolutionName).catch(evolutionFailure);
    return { source: "connect", base64: result.base64 ?? null, code: result.code ?? null, pairingCode: result.pairingCode ?? null };
  });

  /** Consulta o estado na Evolution e sincroniza o banco. */
  app.get<{ Params: { id: string } }>("/instances/:id/status", async (req) => {
    const instance = await load(req.params.id);
    const state = await ctx.evolution.connectionState(instance.evolutionName).catch(evolutionFailure);
    const status = mapConnectionState(state.instance.state);
    if (status !== instance.connectionStatus && !(instance.connectionStatus === "QRCODE" && status !== "OPEN")) {
      await ctx.prisma.$transaction([
        ctx.prisma.whatsappInstance.update({ where: { id: instance.id }, data: { connectionStatus: status } }),
        ctx.prisma.instanceConnectionLog.create({ data: { id: newId(), instanceId: instance.id, status, reason: "sincronizado via connectionState" } }),
      ]);
    }
    return { id: instance.id, state: state.instance.state, connectionStatus: status };
  });

  app.get<{ Params: { id: string } }>("/instances/:id/connection-logs", async (req) => {
    await load(req.params.id);
    return ctx.prisma.instanceConnectionLog.findMany({
      where: { instanceId: req.params.id },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, status: true, reason: true, createdAt: true },
    });
  });

  app.post<{ Params: { id: string } }>("/instances/:id/restart", async (req) => {
    const instance = await load(req.params.id);
    await ctx.evolution.restart(instance.evolutionName).catch(evolutionFailure);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/instances/:id/logout", async (req) => {
    const instance = await load(req.params.id);
    await ctx.evolution.logout(instance.evolutionName).catch(evolutionFailure);
    await ctx.prisma.$transaction([
      ctx.prisma.whatsappInstance.update({ where: { id: instance.id }, data: { connectionStatus: "LOGGED_OUT" } }),
      ctx.prisma.instanceConnectionLog.create({ data: { id: newId(), instanceId: instance.id, status: "LOGGED_OUT", reason: "desconectado pelo painel" } }),
    ]);
    return { ok: true };
  });

  /** Gera novo segredo e reaplica o webhook (rotação de credencial). */
  app.post<{ Params: { id: string } }>("/instances/:id/webhook/rotate", async (req) => {
    const instance = await load(req.params.id);
    const secret = randomSecret();
    await ctx.evolution.setWebhook(instance.evolutionName, webhookUrl(instance.id), secret).catch(evolutionFailure);
    await ctx.prisma.whatsappInstance.update({ where: { id: instance.id }, data: { webhookSecretEnc: ctx.cipher.encrypt(secret) } });
    return { ok: true };
  });

  /** Remove o número: desconecta e apaga na Evolution; o histórico de conversas é mantido. */
  app.delete<{ Params: { id: string } }>("/instances/:id", async (req) => {
    const instance = await load(req.params.id);
    await ctx.evolution.logout(instance.evolutionName).catch(() => undefined);
    await ctx.evolution.deleteInstance(instance.evolutionName).catch((err) => {
      if (!(err instanceof EvolutionError && err.status === 404)) evolutionFailure(err);
    });
    await ctx.prisma.whatsappInstance.update({ where: { id: instance.id }, data: { deletedAt: new Date(), connectionStatus: "LOGGED_OUT", botEnabled: false } });
    return { ok: true };
  });
}
