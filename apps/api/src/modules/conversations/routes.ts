import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../core/context.js";
import { notFound } from "../../core/errors.js";

const listSchema = z.object({
  instanceId: z.string().uuid().optional(),
  take: z.coerce.number().int().min(1).max(100).default(50),
});

/** Leitura básica para conferir a integração (a caixa de entrada completa vem na Fase 4). */
export async function registerConversationRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/conversations", async (req) => {
    const q = listSchema.parse(req.query);
    return ctx.prisma.conversation.findMany({
      where: q.instanceId ? { instanceId: q.instanceId } : {},
      orderBy: { lastMessageAt: { sort: "desc", nulls: "last" } },
      take: q.take,
      include: {
        contact: { select: { id: true, name: true, pushName: true, phoneE164: true } },
        instance: { select: { id: true, name: true, phoneNumber: true } },
      },
    });
  });

  app.get<{ Params: { id: string } }>("/conversations/:id/messages", async (req) => {
    const exists = await ctx.prisma.conversation.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!exists) throw notFound("Conversa");
    return ctx.prisma.message.findMany({
      where: { conversationId: req.params.id },
      orderBy: { waTimestamp: "desc" },
      take: 100,
      select: { id: true, fromMe: true, direction: true, origin: true, type: true, body: true, status: true, waTimestamp: true, attachments: { select: { id: true, mimeType: true, fileName: true, sizeBytes: true } } },
    });
  });
}
