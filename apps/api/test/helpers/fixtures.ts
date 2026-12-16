/** Payloads no formato que a Evolution API 2.3.8 envia nos webhooks. */

export const CUSTOMER_JID = "5511999998888@s.whatsapp.net";

export function textMessageData(opts: { id: string; text?: string; fromMe?: boolean; jid?: string; ts?: number; jidAlt?: string }) {
  return {
    key: { id: opts.id, remoteJid: opts.jid ?? CUSTOMER_JID, fromMe: opts.fromMe ?? false, ...(opts.jidAlt ? { remoteJidAlt: opts.jidAlt } : {}) },
    pushName: "Cliente Teste",
    status: opts.fromMe ? "SERVER_ACK" : "DELIVERY_ACK",
    message: { conversation: opts.text ?? "Olá, quero informações" },
    messageType: "conversation",
    messageTimestamp: opts.ts ?? Math.floor(Date.now() / 1000),
    instanceId: "00000000-0000-0000-0000-000000000000",
    source: "android",
  };
}

export function envelope(instanceName: string, event: string, data: unknown) {
  return {
    event,
    instance: instanceName,
    data,
    destination: "http://api:3001/webhooks/evolution/x",
    date_time: new Date().toISOString(),
    sender: "5511900000000@s.whatsapp.net",
    server_url: "http://evolution:8080",
    apikey: "TOKEN-DA-INSTANCIA-NAO-PODE-SER-GRAVADO",
  };
}
