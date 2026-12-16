/**
 * Cliente HTTP da Evolution API v2.3.8.
 * Endpoints e corpos conferidos no código-fonte da tag 2.3.8 (rotas em src/api/routes e DTOs em
 * src/api/dto). Este é o ÚNICO lugar do sistema que conhece a Evolution.
 */

export const WEBHOOK_EVENTS = [
  "MESSAGES_UPSERT",
  "MESSAGES_UPDATE",
  "SEND_MESSAGE",
  "CONNECTION_UPDATE",
  "QRCODE_UPDATED",
  "CONTACTS_UPDATE",
] as const;

export class EvolutionError extends Error {
  constructor(
    message: string,
    /** status HTTP; 0 = a requisição não chegou a ser respondida */
    public readonly status: number,
    public readonly body: unknown,
    /** true quando não dá para saber se a Evolution executou o pedido (ex.: timeout) */
    public readonly outcomeUnknown = false,
  ) {
    super(message);
    this.name = "EvolutionError";
  }
}

export interface MessageKey {
  id: string;
  remoteJid: string;
  fromMe: boolean;
}

export interface SendResult {
  key: MessageKey;
  messageTimestamp?: number | string;
  status?: string;
}

export interface ConnectResult {
  /** QR Code como data URL (data:image/png;base64,...) */
  base64?: string;
  code?: string;
  pairingCode?: string | null;
  count?: number;
}

export type MediaType = "image" | "video" | "document" | "audio";

export interface MediaDownload {
  mediaType?: string;
  fileName?: string;
  caption?: string;
  mimetype?: string;
  base64: string;
}

export class EvolutionClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly timeoutMs = 20_000,
  ) {}

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(new URL(path, this.baseUrl), {
        method,
        headers: { apikey: this.apiKey, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      // Conexão recusada: o pedido não foi entregue (seguro repetir). Timeout: resultado desconhecido.
      throw new EvolutionError(
        `Evolution API indisponível em ${method} ${path}: ${(err as Error).message}`,
        0,
        null,
        isTimeout,
      );
    }
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* resposta não-JSON */
    }
    if (!res.ok) {
      throw new EvolutionError(`Evolution API respondeu ${res.status} em ${method} ${path}`, res.status, parsed);
    }
    return parsed as T;
  }

  private static seg(instanceName: string) {
    return encodeURIComponent(instanceName);
  }

  createInstance(instanceName: string) {
    return this.request<{ instance: { instanceName: string; instanceId: string; status: string } }>(
      "POST",
      "/instance/create",
      { instanceName, integration: "WHATSAPP-BAILEYS", qrcode: false },
    );
  }

  /** Inicia a conexão e devolve o QR Code (ou código de pareamento). */
  connect(instanceName: string) {
    return this.request<ConnectResult>("GET", `/instance/connect/${EvolutionClient.seg(instanceName)}`);
  }

  connectionState(instanceName: string) {
    return this.request<{ instance: { instanceName: string; state: string } }>(
      "GET",
      `/instance/connectionState/${EvolutionClient.seg(instanceName)}`,
    );
  }

  restart(instanceName: string) {
    return this.request<unknown>("POST", `/instance/restart/${EvolutionClient.seg(instanceName)}`);
  }

  logout(instanceName: string) {
    return this.request<unknown>("DELETE", `/instance/logout/${EvolutionClient.seg(instanceName)}`);
  }

  deleteInstance(instanceName: string) {
    return this.request<unknown>("DELETE", `/instance/delete/${EvolutionClient.seg(instanceName)}`);
  }

  /**
   * Configura o webhook da instância. Com headers.jwt_key, a Evolution assina cada chamada com um
   * JWT HS256 (validade de 10 min) enviado como "Authorization: Bearer ...".
   */
  setWebhook(instanceName: string, url: string, jwtKey: string) {
    return this.request<unknown>("POST", `/webhook/set/${EvolutionClient.seg(instanceName)}`, {
      webhook: {
        enabled: true,
        url,
        headers: { jwt_key: jwtKey },
        byEvents: false,
        base64: false,
        events: [...WEBHOOK_EVENTS],
      },
    });
  }

  sendText(instanceName: string, body: { number: string; text: string; delay?: number; quoted?: { key: { id: string } } }) {
    return this.request<SendResult>("POST", `/message/sendText/${EvolutionClient.seg(instanceName)}`, body);
  }

  sendMedia(
    instanceName: string,
    body: { number: string; mediatype: MediaType; mimetype?: string; caption?: string; fileName?: string; media: string; delay?: number },
  ) {
    return this.request<SendResult>("POST", `/message/sendMedia/${EvolutionClient.seg(instanceName)}`, body);
  }

  sendWhatsAppAudio(instanceName: string, body: { number: string; audio: string; delay?: number }) {
    return this.request<SendResult>("POST", `/message/sendWhatsAppAudio/${EvolutionClient.seg(instanceName)}`, body);
  }

  /** Baixa a mídia de uma mensagem recebida (a Evolution busca a mensagem pelo ID). */
  getBase64FromMediaMessage(instanceName: string, messageId: string) {
    return this.request<MediaDownload>("POST", `/chat/getBase64FromMediaMessage/${EvolutionClient.seg(instanceName)}`, {
      message: { key: { id: messageId } },
      convertToMp4: false,
    });
  }
}
