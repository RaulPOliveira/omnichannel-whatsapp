import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { AppContext } from "../../core/context.js";
import { newId } from "../../core/ids.js";

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "audio/ogg": "ogg",
  "audio/ogg; codecs=opus": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "video/mp4": "mp4",
  "application/pdf": "pdf",
};

/** Baixa a mídia de uma mensagem recebida e grava no volume de mídia. */
export async function downloadMedia(ctx: AppContext, messageId: string): Promise<"SAVED" | "SKIPPED"> {
  const message = await ctx.prisma.message.findUnique({
    where: { id: messageId },
    include: { instance: true, attachments: { select: { id: true } } },
  });
  if (!message || message.attachments.length > 0) return "SKIPPED";

  const media = await ctx.evolution.getBase64FromMediaMessage(message.instance.evolutionName, message.waMessageId);
  const buffer = Buffer.from(media.base64, "base64");
  const mimeType = media.mimetype ?? "application/octet-stream";
  const now = new Date();
  const dir = join(String(now.getUTCFullYear()), String(now.getUTCMonth() + 1).padStart(2, "0"));
  const id = newId();
  const ext = EXT[mimeType] ?? "bin";
  const storageKey = join(dir, `${id}.${ext}`);

  await mkdir(join(ctx.env.MEDIA_DIR, dir), { recursive: true });
  await writeFile(join(ctx.env.MEDIA_DIR, storageKey), buffer, { mode: 0o640 });
  await ctx.prisma.attachment.create({
    data: {
      id,
      messageId,
      mimeType,
      fileName: media.fileName ?? null,
      sizeBytes: buffer.length,
      storageKey,
      sha256: createHash("sha256").update(buffer).digest("hex"),
    },
  });
  return "SAVED";
}
