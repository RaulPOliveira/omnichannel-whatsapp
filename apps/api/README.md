# apps/api

Back-end (Node.js 26 + Fastify 5) e worker (BullMQ). Uma única imagem Docker roda os dois:
`node dist/main.js` (API) e `node dist/worker.js` (worker).

## O que a Fase 3 entrega

- **Números de WhatsApp**: criar, conectar por QR Code, consultar estado, reiniciar, desconectar e
  remover. Cada número ganha um webhook próprio na Evolution, assinado com um segredo exclusivo
  (JWT HS256, guardado criptografado com AES-256-GCM).
- **Recepção de webhooks** (`POST /webhooks/evolution/:instanceId`, só pela rede Docker interna):
  confere a assinatura, grava o evento, responde em milissegundos e enfileira o processamento.
- **Processamento** (worker): mensagens, status (enviada/entregue/lida), conexão e QR Code.
  Grupos, status e canais são ignorados. Cliente identificado por telefone ou, quando o WhatsApp
  esconde o número, pelo identificador LID (unificado depois, quando o telefone aparece).
- **Origem de cada mensagem**: `CLIENTE` (fromMe = false), `ATENDENTE_PAINEL`, `BOT`, `SISTEMA`
  (enviadas pelo sistema, reconhecidas pelo ID) e `ATENDENTE_CELULAR` (fromMe = true digitada no
  celular). Mensagens fromMe nunca disparam resposta; só são registradas.
- **Porta de saída única** (`enqueueOutbound`): nenhuma mensagem sai sem passar pelas regras.
  O sistema nunca inicia conversa; respostas automáticas exigem uma mensagem do cliente
  (fromMe = false) recente na mesma conversa como gatilho, e saem com atraso "humano" aleatório.
- **Mídia recebida**: baixada pela Evolution e guardada em `MEDIA_DIR/aaaa/mm/`, com hash SHA-256.

## Idempotência (nada é processado ou enviado duas vezes)

| Camada | Onde | Chave |
| --- | --- | --- |
| 1 | `webhook_events.dedupe_key` | ID da mensagem (ou ID + status; ou hash do conteúdo) |
| 2 | `messages (instance_id, wa_message_id)` | ID da mensagem no WhatsApp |
| 3 | fila BullMQ | `jobId` = ID do evento / do envio |
| 4 | `automation_runs.trigger_message_id` | usado pelo BOT a partir da Fase 4 |
| 5 | `outbound_messages.idempotency_key` | cabeçalho `Idempotency-Key` do painel |

Envios: só são repetidos quando a mensagem **certamente** não saiu (Evolution fora do ar, 502/503/504).
Timeout é marcado como falha "resultado incerto" e não é repetido, para não duplicar a mensagem.

## Rotas (Fase 3)

Todas sob `/v1` exigem `Authorization: Bearer <ADMIN_API_TOKEN>`. Esse token é **temporário**:
na Fase 4 ele dá lugar ao login com usuários e permissões.

| Método e rota | O que faz |
| --- | --- |
| `GET /health`, `GET /health/ready` | Processo vivo / banco e Redis respondendo |
| `GET /v1/instances` | Lista os números |
| `POST /v1/instances` `{ "name": "Comercial" }` | Cria o número na Evolution e configura o webhook |
| `GET /v1/instances/:id/qrcode` | QR Code para conectar (data URL) |
| `GET /v1/instances/:id/status` | Estado atual, consultado na Evolution |
| `GET /v1/instances/:id/connection-logs` | Histórico de conexões e quedas |
| `POST /v1/instances/:id/restart` · `/logout` · `/webhook/rotate` | Reiniciar, desconectar, trocar o segredo do webhook |
| `PATCH /v1/instances/:id` · `DELETE /v1/instances/:id` | Editar · remover |
| `GET /v1/conversations` · `GET /v1/conversations/:id/messages` | Conversas e mensagens |
| `POST /v1/conversations/:id/messages` (cabeçalho `Idempotency-Key`) | Responder (texto, imagem, vídeo, documento ou áudio) |
| `GET /v1/outbound/:id` | Situação de um envio |

## Estrutura

```
src/config        variáveis de ambiente validadas (zod)
src/core          contexto, logs (com segredos mascarados), criptografia, filas, erros
src/http          servidor Fastify
src/modules/channel-evolution   ÚNICO ponto que conhece a Evolution (cliente, webhook, normalização)
src/modules/instances           números de WhatsApp
src/modules/conversations       contatos e conversas
src/modules/messaging           regras e porta de saída, worker de envio
src/main.ts / src/worker.ts     entradas da API e do worker
test/unit, test/integration     testes (vitest)
```

## Variáveis de ambiente

Definidas no `infra/docker-compose.yml` a partir do `infra/.env`. Ver `src/config/env.ts`.
`RUN_MIGRATIONS=true` (só na API) aplica as migrações do Prisma ao iniciar.
