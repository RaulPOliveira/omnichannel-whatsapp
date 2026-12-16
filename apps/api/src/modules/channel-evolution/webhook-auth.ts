import { jwtVerify } from "jose";

/**
 * Valida o JWT que a Evolution gera quando o webhook tem headers.jwt_key
 * (webhook.controller.ts: HS256, payload { iat, exp: iat+600, app: "evolution", action: "webhook" }).
 */
export async function verifyEvolutionJwt(authorization: string | undefined, secret: string): Promise<boolean> {
  if (!authorization?.startsWith("Bearer ")) return false;
  const token = authorization.slice("Bearer ".length).trim();
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ["HS256"],
      clockTolerance: 60,
    });
    return payload.app === "evolution" && payload.action === "webhook" && typeof payload.exp === "number";
  } catch {
    return false;
  }
}
