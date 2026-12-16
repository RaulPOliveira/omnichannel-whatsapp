import { describe, expect, it } from "vitest";
import { FieldCipher, randomSecret, safeEqual, sha256 } from "../../src/core/crypto.js";
import { verifyEvolutionJwt } from "../../src/modules/channel-evolution/webhook-auth.js";
import { evolutionJwt } from "../helpers/jwt.js";

const KEY = "a".repeat(64);

describe("FieldCipher", () => {
  it("cifra e decifra", () => {
    const c = new FieldCipher(KEY);
    const enc = c.encrypt("segredo");
    expect(enc).not.toContain("segredo");
    expect(enc.startsWith("v1.")).toBe(true);
    expect(c.decrypt(enc)).toBe("segredo");
  });
  it("cada cifragem usa IV novo", () => {
    const c = new FieldCipher(KEY);
    expect(c.encrypt("x")).not.toBe(c.encrypt("x"));
  });
  it("detecta adulteração", () => {
    const c = new FieldCipher(KEY);
    const parts = c.encrypt("segredo").split(".");
    parts[3] = Buffer.from("outro").toString("base64");
    expect(() => c.decrypt(parts.join("."))).toThrow();
  });
  it("chave errada não decifra", () => {
    const enc = new FieldCipher(KEY).encrypt("segredo");
    expect(() => new FieldCipher("b".repeat(64)).decrypt(enc)).toThrow();
  });
});

describe("utilitários", () => {
  it("randomSecret gera hex do tamanho pedido", () => {
    expect(randomSecret(16)).toMatch(/^[0-9a-f]{32}$/);
  });
  it("sha256 e safeEqual", () => {
    expect(sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("verifyEvolutionJwt", () => {
  const secret = "s".repeat(64);
  it("aceita token válido", async () => {
    expect(await verifyEvolutionJwt(`Bearer ${await evolutionJwt(secret)}`, secret)).toBe(true);
  });
  it("recusa segredo errado", async () => {
    expect(await verifyEvolutionJwt(`Bearer ${await evolutionJwt("outro")}`, secret)).toBe(false);
  });
  it("recusa token expirado", async () => {
    expect(await verifyEvolutionJwt(`Bearer ${await evolutionJwt(secret, {}, -120)}`, secret)).toBe(false);
  });
  it("recusa app/action diferentes", async () => {
    expect(await verifyEvolutionJwt(`Bearer ${await evolutionJwt(secret, { action: "outra" })}`, secret)).toBe(false);
  });
  it("recusa ausência de cabeçalho", async () => {
    expect(await verifyEvolutionJwt(undefined, secret)).toBe(false);
    expect(await verifyEvolutionJwt("Basic abc", secret)).toBe(false);
  });
});
