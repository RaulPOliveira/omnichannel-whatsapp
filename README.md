# Omnichannel WhatsApp

Plataforma própria de atendimento via WhatsApp: vários números numa única caixa de entrada,
primeiro atendimento automatizado (n8n + IA) e equipes de vendas e pós-venda assumindo as conversas.

| Parte | Onde roda | Tecnologia |
| --- | --- | --- |
| Painel | Vercel | Next.js 16.5 + React 19 |
| Back-end e worker | Computador dedicado (Docker) | Node.js 26, Fastify 5, Socket.IO, BullMQ, Prisma 7 |
| WhatsApp | Computador dedicado (Docker) | Evolution API 2.3.8 |
| Automação | Computador dedicado (Docker) | n8n 3.6.4 |
| Dados | Computador dedicado (Docker) | PostgreSQL 18.7, Redis 8.12 |
| Acesso externo | Cloudflare | Cloudflare Tunnel (`cloudflared` 2026.12.0) + Caddy interno |

## Estado atual

- [x] Fase 1 — Arquitetura (aprovada em 15/12/2026)
- [ ] Fase 2 — Infraestrutura (`infra/`, guias em `docs/operacao/`)
- [ ] Fases 3 a 9

## Estrutura

```
apps/api        back-end + worker (Fase 3/4)
apps/web        painel Next.js, publicado na Vercel (Fase 5)
packages/db     schema.prisma, migrações (Prisma 7)
n8n/workflows   fluxos 01 a 10 versionados (Fase 6)
infra/          Docker Compose, Caddy, backup
docs/           arquitetura, operação, decisões (ADR)
```

## Começar

Instalação no computador dedicado: [docs/operacao/instalacao-ubuntu.md](docs/operacao/instalacao-ubuntu.md).
Acesso externo (painel na Vercel → back-end): [docs/operacao/cloudflare-tunnel.md](docs/operacao/cloudflare-tunnel.md).

Regras que nunca mudam: o BOT só responde quando `key.fromMe = false`, nunca inicia conversa,
e o PostgreSQL é a fonte de verdade (o n8n consulta o back-end). Ver [docs/arquitetura.md](docs/arquitetura.md).
