import { describe, expect, it } from "vitest";
import { checkCanSend, humanTypingDelayMs, isSafeToRetry } from "../../src/modules/messaging/rules.js";

const now = new Date("2026-12-16T12:00:00Z");
const recent = new Date(now.getTime() - 60_000);

describe("checkCanSend: o sistema nunca inicia conversas", () => {
  it("bloqueia qualquer envio se o cliente nunca escreveu", () => {
    for (const origin of ["ATENDENTE_PAINEL", "BOT", "SISTEMA"] as const) {
      const r = checkCanSend({ origin, conversationId: "c1", customerHasWritten: false, now });
      expect(r).toMatchObject({ ok: false, code: "CONVERSA_NAO_INICIADA_PELO_CLIENTE" });
    }
  });
  it("atendente pode responder conversa iniciada pelo cliente", () => {
    expect(checkCanSend({ origin: "ATENDENTE_PAINEL", conversationId: "c1", customerHasWritten: true, now }).ok).toBe(true);
  });
  it("BOT exige gatilho", () => {
    expect(checkCanSend({ origin: "BOT", conversationId: "c1", customerHasWritten: true, now })).toMatchObject({ code: "SEM_GATILHO" });
  });
  it("BOT nunca responde a fromMe = true", () => {
    const r = checkCanSend({ origin: "BOT", conversationId: "c1", customerHasWritten: true, trigger: { conversationId: "c1", fromMe: true, waTimestamp: recent }, now });
    expect(r).toMatchObject({ ok: false, code: "GATILHO_FROM_ME" });
  });
  it("gatilho de outra conversa é recusado", () => {
    const r = checkCanSend({ origin: "SISTEMA", conversationId: "c1", customerHasWritten: true, trigger: { conversationId: "c2", fromMe: false, waTimestamp: recent }, now });
    expect(r).toMatchObject({ code: "GATILHO_OUTRA_CONVERSA" });
  });
  it("gatilho antigo é recusado", () => {
    const old = new Date(now.getTime() - 31 * 60_000);
    const r = checkCanSend({ origin: "BOT", conversationId: "c1", customerHasWritten: true, trigger: { conversationId: "c1", fromMe: false, waTimestamp: old }, now });
    expect(r).toMatchObject({ code: "GATILHO_EXPIRADO" });
  });
  it("BOT com gatilho válido do cliente pode responder", () => {
    const r = checkCanSend({ origin: "BOT", conversationId: "c1", customerHasWritten: true, trigger: { conversationId: "c1", fromMe: false, waTimestamp: recent }, now });
    expect(r.ok).toBe(true);
  });
});

describe("humanTypingDelayMs", () => {
  it("fica entre 1,2 s e 8 s", () => {
    for (const r of [0, 0.5, 0.999]) {
      for (const text of ["", "ok", "x".repeat(100), "x".repeat(5000)]) {
        const d = humanTypingDelayMs(text, () => r);
        expect(d).toBeGreaterThanOrEqual(1200);
        expect(d).toBeLessThanOrEqual(8000);
      }
    }
  });
  it("texto maior demora mais", () => {
    expect(humanTypingDelayMs("x".repeat(120), () => 0.5)).toBeGreaterThan(humanTypingDelayMs("x".repeat(20), () => 0.5));
  });
  it("varia com o acaso", () => {
    const t = "x".repeat(60);
    expect(humanTypingDelayMs(t, () => 0)).not.toBe(humanTypingDelayMs(t, () => 0.99));
  });
});

describe("isSafeToRetry", () => {
  it("timeout nunca é repetido (pode ter saído)", () => {
    expect(isSafeToRetry({ status: 0, outcomeUnknown: true })).toBe(false);
  });
  it("conexão recusada e 502/503/504 podem ser repetidos", () => {
    for (const status of [0, 502, 503, 504]) expect(isSafeToRetry({ status, outcomeUnknown: false })).toBe(true);
  });
  it("4xx e 500 não são repetidos", () => {
    for (const status of [400, 401, 404, 500]) expect(isSafeToRetry({ status, outcomeUnknown: false })).toBe(false);
  });
});
