import type { FastifyInstance } from "fastify";
import type { AppContext } from "../../core/context.js";
import { AppError } from "../../core/errors.js";
import { enqueueOutbound, outboundPayloadSchema } from "./service.js";

export async function registerMessagingRoutes(app: FastifyInstance, ctx: AppContext) {
  /**
   * Envio manual pelo painel. Exige o cabeçalho Idempotency-Key: repetir a mesma chave devolve o
   * mesmo envio, sem mandar a mensagem de novo (clique duplo, reconexão, retentativa do navegador).
   */
  app.post<{ Params: { id: string } }>("/conversations/:id/messages", async (req, reply) => {
    const key = req.headers["idempotency-key"];
    if (typeof key !== "string" || key.length < 8 || key.length > 200) {
      throw new AppError(400, "IDEMPOTENCY_KEY_OBRIGATORIA", "Envie o cabeçalho Idempotency-Key (8 a 200 caracteres).");
    }
    const payload = outboundPayloadSchema.parse(req.body);
    const { outbound, duplicate } = await enqueueOutbound(ctx, {
      conversationId: req.params.id,
      origin: "ATENDENTE_PAINEL",
      idempotencyKey: `painel:${key}`,
      payload,
      sentById: null, // preenchido com o usuário logado na Fase 4
    });
    reply.code(duplicate ? 200 : 202);
    return { id: outbound.id, status: outbound.status, duplicate };
  });

  app.get<{ Params: { id: string } }>("/outbound/:id", async (req) => {
    const o = await ctx.prisma.outboundMessage.findUnique({
      where: { id: req.params.id },
      select: { id: true, status: true, waMessageId: true, lastError: true, attempts: true, createdAt: true, sentAt: true },
    });
    if (!o) throw new AppError(404, "NAO_ENCONTRADO", "Envio não encontrado");
    return o;
  });
}
