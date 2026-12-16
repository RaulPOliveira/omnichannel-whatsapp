import { z } from "zod";

/** Variáveis de ambiente do back-end, validadas na partida (falha rápido se faltar algo). */
const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  EVOLUTION_BASE_URL: z.string().url(),
  EVOLUTION_API_KEY: z.string().min(16),
  /** 32 bytes em hex (64 caracteres): chave AES-256-GCM dos campos sensíveis. */
  APP_ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, "precisa ter 64 caracteres hexadecimais"),
  /** Endereço pelo qual a Evolution alcança esta API (rede Docker interna). */
  WEBHOOK_BASE_URL: z.string().url().default("http://api:3001"),
  /**
   * Token temporário de administração (Fase 3). Substituído pelo login com sessões e
   * permissões na Fase 4.
   */
  ADMIN_API_TOKEN: z.string().min(32),
  MEDIA_DIR: z.string().default("/data/media"),
  WORKER_HEALTH_PORT: z.coerce.number().int().positive().default(3002),
  /** Dias que o payload bruto dos webhooks processados fica guardado (auditoria/diagnóstico). */
  WEBHOOK_EVENTS_RETENTION_DAYS: z.coerce.number().int().min(1).default(30),
  /** Tamanho máximo de mídia enviada pelo painel (bytes). */
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(16 * 1024 * 1024),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Configuração inválida:\n${issues}`);
  }
  return parsed.data;
}
