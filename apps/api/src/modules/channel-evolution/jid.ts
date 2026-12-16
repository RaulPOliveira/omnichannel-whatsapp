/** Identificadores do WhatsApp (JID) e normalização de telefone. */

export type ChatKind = "user" | "lid" | "group" | "broadcast" | "newsletter" | "unknown";

export interface ParsedJid {
  kind: ChatKind;
  /** Telefone em E.164 (+5511999998888), quando o JID é de usuário */
  phoneE164: string | null;
  /** Identificador LID completo (123@lid), quando houver */
  lid: string | null;
}

export function parseJid(jid: string | null | undefined): ParsedJid {
  if (!jid) return { kind: "unknown", phoneE164: null, lid: null };
  const [userPart = "", server = ""] = jid.split("@");
  const user = userPart.split(":")[0] ?? ""; // remove sufixo de dispositivo (5511...:12@s.whatsapp.net)
  switch (server) {
    case "s.whatsapp.net":
    case "c.us":
      return { kind: "user", phoneE164: /^\d{8,15}$/.test(user) ? `+${user}` : null, lid: null };
    case "lid":
      return { kind: "lid", phoneE164: null, lid: `${user}@lid` };
    case "g.us":
      return { kind: "group", phoneE164: null, lid: null };
    case "broadcast":
      return { kind: "broadcast", phoneE164: null, lid: null };
    case "newsletter":
      return { kind: "newsletter", phoneE164: null, lid: null };
    default:
      return { kind: "unknown", phoneE164: null, lid: null };
  }
}

/** Número no formato aceito pela Evolution para envio (só dígitos, com DDI). */
export function toEvolutionNumber(phoneE164: string): string {
  return phoneE164.replace(/\D/g, "");
}
