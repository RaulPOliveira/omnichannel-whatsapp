/** Erro de negócio com status HTTP e código estável (o painel traduz pelo código). */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const notFound = (what: string) => new AppError(404, "NAO_ENCONTRADO", `${what} não encontrado(a)`);

/** Sinaliza ao worker que o job deve ser tentado de novo mais tarde (não é falha definitiva). */
export class RetryLaterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RetryLaterError";
  }
}

/** Código de violação de chave única do Prisma. */
export function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002";
}
