# Conectar um número e testar a Fase 3

Na Fase 3 ainda não há painel: os números são cadastrados pela API, com o token temporário
`ADMIN_API_TOKEN` do `infra/.env`. Na Fase 4 isso passa a ser feito pelo painel, com login.

## 1. Subir o back-end

Quem já tinha o `.env` da Fase 2 precisa acrescentar duas linhas (gere o token com `openssl rand -hex 32`):

```bash
cd /opt/omnichannel/infra
echo "ADMIN_API_TOKEN=$(openssl rand -hex 32)" >> .env
echo "LOG_LEVEL=info" >> .env
git pull
docker compose --profile app up -d --build
docker compose ps        # api e worker devem ficar "healthy"
```

A API aplica as migrações do banco sozinha ao iniciar (`docker compose logs api` mostra
"All migrations have been successfully applied").

## 2. Preparar o terminal

Os comandos abaixo usam o endereço público da API (pelo Cloudflare Tunnel). Rode num computador
com `curl` e `jq`:

```bash
API=https://api.seudominio.com.br          # o API_DOMAIN do .env
TOKEN=cole_aqui_o_ADMIN_API_TOKEN
auth=(-H "Authorization: Bearer $TOKEN")
```

> Sem o túnel ainda configurado, rode no próprio computador dedicado, dentro do container:
> `docker compose exec api wget -qO- --header "Authorization: Bearer $TOKEN" http://127.0.0.1:3001/v1/instances`

## 3. Cadastrar o número

```bash
curl -s "${auth[@]}" -H "Content-Type: application/json" \
  -d '{"name":"Comercial"}' "$API/v1/instances" | jq
ID=cole_aqui_o_id_devolvido
```

## 4. Ler o QR Code

```bash
curl -s "${auth[@]}" "$API/v1/instances/$ID/qrcode" \
  | jq -r .base64 | sed 's/^data:image\/png;base64,//' | base64 -d > qrcode.png
```

Abra `qrcode.png` e, no celular: WhatsApp → Aparelhos conectados → Conectar um aparelho.
O QR Code vale por cerca de 1 minuto; se expirar, rode o comando de novo.

Confira a conexão:

```bash
curl -s "${auth[@]}" "$API/v1/instances/$ID/status" | jq           # connectionStatus: "OPEN"
curl -s "${auth[@]}" "$API/v1/instances/$ID/connection-logs" | jq   # histórico de conexões
```

## 5. Testes de validação da Fase 3

| Teste | Como | Resultado esperado |
| --- | --- | --- |
| Mensagem do cliente | De outro celular, mande "oi" para o número | Aparece em `GET /v1/conversations` com `unreadCount: 1` |
| Mensagem pelo celular | Responda pelo próprio celular conectado | Gravada com `origin: "ATENDENTE_CELULAR"`; nenhuma resposta automática |
| Resposta pela API | Comando abaixo | O cliente recebe; a mensagem aparece com `origin: "ATENDENTE_PAINEL"` |
| Clique duplo | Repita o comando abaixo com a mesma `Idempotency-Key` | Devolve `"duplicate": true`; o cliente recebe uma vez só |
| Nunca iniciar conversa | Tente responder numa conversa em que o cliente não escreveu | Recusado: `CONVERSA_NAO_INICIADA_PELO_CLIENTE` |
| Grupo | Mande mensagem num grupo de que o número participa | Ignorada |
| Queda | Desligue a internet do computador por 1 minuto | Histórico mostra a queda e a reconexão |
| Imagem recebida | O cliente manda uma foto | Arquivo salvo no volume `media_data` |

```bash
CONV=$(curl -s "${auth[@]}" "$API/v1/conversations" | jq -r '.[0].id')
curl -s "${auth[@]}" "$API/v1/conversations/$CONV/messages" | jq

curl -s "${auth[@]}" -H "Content-Type: application/json" -H "Idempotency-Key: teste-$(date +%s)" \
  -d '{"type":"text","text":"Olá! Recebemos sua mensagem."}' \
  "$API/v1/conversations/$CONV/messages" | jq
```

## Problemas comuns

| Sintoma | Causa provável | O que fazer |
| --- | --- | --- |
| `401 NAO_AUTENTICADO` | Token errado | Confira `ADMIN_API_TOKEN` no `.env` |
| `502 EVOLUTION_FALHOU` | Evolution fora do ar | `docker compose ps evolution` e `docker compose logs evolution` |
| QR Code vazio (`base64: null`) | Sem acesso à internet ou número já conectado | Verifique a internet; consulte `/status` |
| `409 NUMERO_DESCONECTADO` | O número caiu | Leia o QR Code de novo |
| Mensagens não chegam | Webhook | `docker compose logs api | grep webhook`; o webhook só funciona pela rede interna (`http://api:3001`) |
