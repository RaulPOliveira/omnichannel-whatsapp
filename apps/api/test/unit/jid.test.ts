import { describe, expect, it } from "vitest";
import { parseJid, toEvolutionNumber } from "../../src/modules/channel-evolution/jid.js";

describe("parseJid", () => {
  it("usuário comum vira telefone E.164", () => {
    expect(parseJid("5511999998888@s.whatsapp.net")).toEqual({ kind: "user", phoneE164: "+5511999998888", lid: null });
  });
  it("remove sufixo de dispositivo", () => {
    expect(parseJid("5511999998888:12@s.whatsapp.net").phoneE164).toBe("+5511999998888");
  });
  it("LID sem telefone", () => {
    expect(parseJid("123456789012345@lid")).toEqual({ kind: "lid", phoneE164: null, lid: "123456789012345@lid" });
  });
  it.each([
    ["120363000000000000@g.us", "group"],
    ["status@broadcast", "broadcast"],
    ["120363000000000000@newsletter", "newsletter"],
    ["qualquer@coisa", "unknown"],
    ["", "unknown"],
  ])("%s -> %s", (jid, kind) => {
    expect(parseJid(jid).kind).toBe(kind);
  });
  it("número com formato inválido não vira telefone", () => {
    expect(parseJid("abc@s.whatsapp.net").phoneE164).toBeNull();
  });
  it("toEvolutionNumber deixa só dígitos", () => {
    expect(toEvolutionNumber("+55 (11) 99999-8888")).toBe("5511999998888");
  });
});
