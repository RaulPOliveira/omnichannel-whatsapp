# ADR 0001 — Back-end recebe os webhooks e é a fonte de verdade

- Status: aceito (15/12/2026)
- Contexto: o n8n não pode ser a fonte de verdade e a regra do `fromMe` precisa ser garantida sempre.
- Decisão: a Evolution API envia webhooks ao back-end, que grava tudo no PostgreSQL, aplica a regra do
  `fromMe` e a verificação do BOT, e só então aciona o n8n. O n8n acessa dados só pela API interna.
- Consequências: um fluxo mal configurado no n8n não consegue responder sem passar pelas regras; o
  back-end confere o BOT de novo antes de cada envio.
