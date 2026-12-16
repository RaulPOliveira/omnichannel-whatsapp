import { v7 } from "uuid";

/** UUID v7: ordenável por tempo, bom para índices. */
export const newId = (): string => v7();
