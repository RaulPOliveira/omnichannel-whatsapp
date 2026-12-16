/**
 * Regras da porta de saída. Funções puras, cobertas por testes.
 *
 * REGRA FUNDAMENTAL: o sistema nunca inicia conversas.
 *  - Envio automático (BOT/SISTEMA) exige uma mensagem do CLIENTE (fromMe = false) como gatilho,
 *    na mesma conversa e recente.
 *  - Envio manual (atendente) só em conversa em que o cliente já escreveu alguma vez.
 */

export type SendOrigin = "ATENDENTE_PAINEL" | "BOT" | "SISTEMA";

export interface SendCheckInput {
  origin: SendOrigin;
  conversationId: string;
  /** Existe ao menos uma mensagem do cliente nesta conversa? */
  customerHasWritten: boolean;
  /** Mensagem que motivou a resposta automática (obrigatória para BOT/SISTEMA). */
  trigger?: { conversationId: string; fromMe: boolean; waTimestamp: Date } | null;
  now?: Date;
  /** Janela máxima entre a mensagem do cliente e a resposta automática. */
  maxTriggerAgeMs?: number;
}

export type SendCheck = { ok: true } | { ok: false; code: string; reason: string };

export const DEFAULT_MAX_TRIGGER_AGE_MS = 30 * 60_000;

export function checkCanSend(input: SendCheckInput): SendCheck {
  if (!input.customerHasWritten) {
    return { ok: false, code: "CONVERSA_NAO_INICIADA_PELO_CLIENTE", reason: "O cliente nunca escreveu nesta conversa; o sistema não inicia conversas." };
  }
  if (input.origin === "ATENDENTE_PAINEL") return { ok: true };

  const t = input.trigger;
  if (!t) return { ok: false, code: "SEM_GATILHO", reason: "Envio automático sem mensagem do cliente como gatilho." };
  if (t.fromMe) return { ok: false, code: "GATILHO_FROM_ME", reason: "O gatilho não foi enviado pelo cliente (fromMe = true)." };
  if (t.conversationId !== input.conversationId) return { ok: false, code: "GATILHO_OUTRA_CONVERSA", reason: "O gatilho pertence a outra conversa." };
  const age = (input.now ?? new Date()).getTime() - t.waTimestamp.getTime();
  if (age > (input.maxTriggerAgeMs ?? DEFAULT_MAX_TRIGGER_AGE_MS)) {
    return { ok: false, code: "GATILHO_EXPIRADO", reason: "A mensagem do cliente é antiga demais para uma resposta automática." };
  }
  return { ok: true };
}

/**
 * Atraso "humano" antes de uma resposta automática (parâmetro delay da Evolution, em ms):
 * proporcional ao tamanho do texto, com variação aleatória, entre 1,2 s e 8 s.
 */
export function humanTypingDelayMs(text: string, random: () => number = Math.random): number {
  const base = 900 + text.length * 35; // ~35 ms por caractere
  const jitter = 0.75 + random() * 0.6; // 75% a 135%
  return Math.round(Math.min(8000, Math.max(1200, base * jitter)));
}

/** Erros da Evolution em que é seguro tentar o envio de novo (a mensagem certamente não saiu). */
export function isSafeToRetry(err: { status: number; outcomeUnknown: boolean }): boolean {
  if (err.outcomeUnknown) return false; // timeout: pode ter saído; repetir arrisca duplicar
  if (err.status === 0) return true; // conexão recusada / indisponível
  return err.status === 502 || err.status === 503 || err.status === 504;
}
