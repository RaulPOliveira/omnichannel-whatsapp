import type { PrismaClient } from "@omni/db";
import { isUniqueViolation } from "../../core/errors.js";
import { newId } from "../../core/ids.js";

type Tx = Omit<PrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">;

/**
 * Encontra ou cria o cliente pelo telefone (E.164) ou, na falta dele, pelo LID.
 * Um mesmo cliente é único no sistema, mesmo conversando com vários números.
 */
export async function upsertContact(
  db: Tx,
  input: { phoneE164: string | null; lid: string | null; pushName: string | null; inbound: boolean; at: Date },
) {
  const { phoneE164, lid, pushName, inbound, at } = input;
  if (!phoneE164 && !lid) throw new Error("Mensagem sem telefone e sem LID");

  const find = () =>
    db.contact.findFirst({
      where: { OR: [...(phoneE164 ? [{ phoneE164 }] : []), ...(lid ? [{ waLid: lid }] : [])] },
      orderBy: { createdAt: "asc" },
    });

  let contact = await find();
  if (!contact) {
    try {
      contact = await db.contact.create({
        data: {
          id: newId(),
          phoneE164,
          waLid: lid,
          pushName,
          name: pushName,
          origin: "WhatsApp",
          firstContactAt: at,
          lastContactAt: inbound ? at : null,
        },
      });
      return { contact, created: true };
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      contact = await find(); // criado em paralelo por outro evento
      if (!contact) throw err;
    }
  }

  const data: Record<string, unknown> = {};
  if (phoneE164 && !contact.phoneE164) data.phoneE164 = phoneE164;
  if (lid && !contact.waLid) data.waLid = lid;
  if (pushName && pushName !== contact.pushName) data.pushName = pushName;
  if (pushName && !contact.name) data.name = pushName;
  if (inbound && (!contact.lastContactAt || contact.lastContactAt < at)) data.lastContactAt = at;
  if (Object.keys(data).length > 0) {
    try {
      contact = await db.contact.update({ where: { id: contact.id }, data });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err; // telefone/LID já ligado a outro cadastro: unificação manual
    }
  }
  return { contact, created: false };
}

/** Conversa única por (número de WhatsApp, cliente). */
export async function upsertConversation(db: Tx, input: { instanceId: string; contactId: string; remoteJid: string }) {
  const where = { instanceId_contactId: { instanceId: input.instanceId, contactId: input.contactId } };
  const existing = await db.conversation.findUnique({ where });
  if (existing) return existing;
  try {
    return await db.conversation.create({ data: { id: newId(), ...input } });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const again = await db.conversation.findUnique({ where });
    if (!again) throw err;
    return again;
  }
}
