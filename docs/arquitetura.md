# Arquitetura

O documento completo da Fase 1 (requisitos, riscos, diagramas, modelo de dados, plano por fases)
foi revisado e aprovado em 15/12/2026. Este arquivo guarda o resumo das decisões que valem para o código.

## Regras fundamentais

1. **fromMe**: evento com `data.key.fromMe = true` nunca aciona automação. Se a mensagem não foi
   enviada pelo sistema (ID desconhecido), é tratada como resposta humana pelo celular e o atendimento
   vai para `ATENDIMENTO_HUMANO` (configurável).
2. **BOT em três níveis**: global (`global_settings.bot_enabled`), por número
   (`whatsapp_instances.bot_enabled`) e por conversa (`conversations.bot_paused`) — e o atendimento
   precisa estar em `BOT_ATIVO`.
3. **Estados**: `BOT_ATIVO`, `BOT_DESATIVADO`, `ATENDIMENTO_HUMANO`, `AGUARDANDO_ATENDENTE`,
   `ATENDIMENTO_FINALIZADO`, com transições auditadas em `ticket_events`.
4. **Nunca iniciar conversas**: envio de origem BOT/SISTEMA exige `trigger_message_id` de uma mensagem
   do cliente no mesmo atendimento. Atendentes não abrem conversa com quem nunca escreveu.
5. **Idempotência em 5 camadas**: `webhook_events.dedupe_key`, `messages(instance_id, wa_message_id)`,
   `jobId` do BullMQ, `automation_runs.trigger_message_id`, `outbound_messages.idempotency_key`.
6. **Fonte de verdade**: PostgreSQL. A Evolution manda webhooks ao back-end; o back-end aciona o n8n;
   o n8n lê e grava só pela API interna `/internal/v1`.

## Parâmetros aprovados

| Parâmetro | Valor |
| --- | --- |
| Janela de agrupamento de mensagens | 15 s |
| Idade máxima para o BOT responder | 10 min (mais antigas vão para fila humana) |
| Fora do horário | Responde que o cliente será atendido no próximo horário de funcionamento |
| Saudações | 05:00–11:59 / 12:00–17:59 / 18:00–04:59, fuso America/Sao_Paulo |
| Comportamento humano | Atraso de digitação proporcional ao texto, com variação aleatória; limite de envio por número |
| Provedor de IA | Em aberto (Fase 7) |

## Fatos verificados na Fase 2 (Evolution API 2.3.8)

- `POST /instance/create`, `POST /webhook/set/{instance}`, `GET /instance/connectionState/{instance}`,
  `POST /instance/restart/{instance}`, `DELETE /instance/delete/{instance}` funcionam como documentado.
- Com `headers.jwt_key` no webhook, cada chamada chega com `Authorization: Bearer <JWT HS256>`
  (`app: evolution`, `action: webhook`, validade de 10 min) — assinatura conferida.
- Corpo do webhook: `event`, `instance`, `data`, `destination`, `date_time`, `server_url`, `apikey`
  (+ `sender` em eventos de mensagem).
- `CORS_ORIGIN` precisa ser `*`: com uma lista, a Evolution recusa chamadas servidor-a-servidor
  (sem cabeçalho Origin) com "Not allowed by CORS".

## Implementado na Fase 3 (integração com a Evolution API)

- Fluxo: Evolution → `POST /webhooks/evolution/:instanceId` (rede interna, JWT por número) →
  `webhook_events` → fila `evolution-events` → worker → `contacts` / `conversations` / `messages`.
- Envio: `enqueueOutbound` (única porta de saída, aplica as regras) → `outbound_messages` → fila
  `outbound-messages` → Evolution (`sendText`, `sendMedia`, `sendWhatsAppAudio`).
- Origem das mensagens fromMe: se o ID está em `outbound_messages`, foi o sistema (painel/BOT);
  senão, foi digitada no celular (`ATENDENTE_CELULAR`). Se o eco chega antes da resposta do envio,
  o evento espera e é reprocessado.
- Histórico de conexão grava só mudanças de estado (sem internet a Evolution repete "connecting"
  dezenas de vezes por minuto — observado no teste ponta a ponta).
- Retenção: o payload bruto de webhooks já processados é apagado após 30 dias
  (`WEBHOOK_EVENTS_RETENTION_DAYS`); as mensagens ficam em `messages`.
- Recuperação: a cada minuto o worker reenfileira eventos e envios que ficaram para trás
  (Redis fora do ar, queda do worker). Envio travado em "enviando" vira falha "resultado incerto",
  nunca é repetido às cegas.
- Autenticação das rotas `/v1`: token temporário `ADMIN_API_TOKEN` até o login da Fase 4.
