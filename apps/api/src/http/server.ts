import Fastify, { type FastifyBaseLogger, type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import type { AppContext } from "../core/context.js";
import { safeEqual } from "../core/crypto.js";
import { AppError } from "../core/errors.js";
import { registerEvolutionWebhook } from "../modules/channel-evolution/webhook.routes.js";
import { registerConversationRoutes } from "../modules/conversations/routes.js";
import { registerInstanceRoutes } from "../modules/instances/routes.js";
import { registerMessagingRoutes } from "../modules/messaging/routes.js";

export async function buildServer(ctx: AppContext): Promise<FastifyInstance> {
  const app = Fastify({
    loggerInstance: ctx.logger as unknown as FastifyBaseLogger,
    bodyLimit: Math.ceil(ctx.env.MAX_UPLOAD_BYTES * 1.4), // base64 ocupa ~4/3
    trustProxy: true,
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({ error: err.code, message: err.message });
    }
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: "DADOS_INVALIDOS", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: "REQUISICAO_INVALIDA", message: (err as Error).message });
    }
    req.log.error({ err }, "erro não tratado");
    return reply.code(500).send({ error: "ERRO_INTERNO", message: "Erro interno" });
  });

  // Saúde: /health (processo vivo) e /health/ready (banco e Redis respondendo).
  app.get("/health", { logLevel: "warn" }, async () => ({ ok: true }));
  app.get("/health/ready", { logLevel: "warn" }, async (_req, reply) => {
    try {
      await ctx.prisma.$queryRaw`SELECT 1`;
      await ctx.redis.ping();
      return { ok: true };
    } catch (err) {
      ctx.logger.error({ err }, "health/ready falhou");
      return reply.code(503).send({ ok: false });
    }
  });

  // Webhooks da Evolution (autenticados por JWT por instância, não pelo token de admin).
  await registerEvolutionWebhook(app, ctx);

  // Rotas administrativas. Fase 3: token de administração temporário (Authorization: Bearer).
  // Fase 4: substituído por login com sessões e permissões (RBAC).
  await app.register(async (admin) => {
    admin.addHook("onRequest", async (req, reply) => {
      const auth = req.headers.authorization ?? "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      if (!token || !safeEqual(token, ctx.env.ADMIN_API_TOKEN)) {
        return reply.code(401).send({ error: "NAO_AUTENTICADO" });
      }
    });
    await registerInstanceRoutes(admin, ctx);
    await registerConversationRoutes(admin, ctx);
    await registerMessagingRoutes(admin, ctx);
  }, { prefix: "/v1" });

  return app;
}
