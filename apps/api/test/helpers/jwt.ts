import { SignJWT } from "jose";

/** Mesmo formato do JWT gerado pela Evolution (webhook.controller.ts). */
export async function evolutionJwt(secret: string, overrides: Record<string, unknown> = {}, expSeconds = 600) {
  const iat = Math.floor(Date.now() / 1000);
  return new SignJWT({ app: "evolution", action: "webhook", ...overrides })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt(iat)
    .setExpirationTime(iat + expSeconds)
    .sign(new TextEncoder().encode(secret));
}
