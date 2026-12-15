# ADR 0002 — Painel hospedado na Vercel

- Status: aceito (15/12/2026)
- Decisão: o painel Next.js é publicado na Vercel. Back-end, worker, n8n, Evolution API, PostgreSQL e
  Redis ficam no computador dedicado.
- Consequências:
  - o back-end precisa de um endereço HTTPS público para o painel: ver ADR 0003 (Cloudflare Tunnel);
  - painel e API ficam em domínios diferentes: CORS restrito a `PANEL_URL`; o WebSocket autentica com
    token de curta duração emitido pela API;
  - o Compose não tem mais o serviço `web`.
