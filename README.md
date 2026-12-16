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
- [x] Fase 2 — Infraestrutura (`infra/`, guias em `docs/operacao/`) — entregue; instalação no computador dedicado pendente
- [ ] Fase 3 — Integração com a Evolution API (`apps/api`) — em validação
- [ ] Fases 4 a 9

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
Conectar um número e testar a Fase 3: [docs/operacao/conectar-numero.md](docs/operacao/conectar-numero.md).

## Desenvolvimento

Requer Node.js 26 e pnpm 12.29.0 (`npm install -g pnpm@12.29.0`).

```bash
pnpm install
pnpm build          # gera o cliente Prisma e compila (exige DATABASE_URL definida; qualquer valor serve)
pnpm typecheck
pnpm test:unit
# integração: PostgreSQL e Redis descartáveis
TEST_DATABASE_URL=postgresql://... TEST_REDIS_URL=redis://.../1 pnpm test:integration
```

O CI (`.github/workflows/ci.yml`) roda tudo isso a cada pull request, aplica as migrações num banco
limpo, confere se o schema e as migrações batem e constrói a imagem Docker da API.

Regras que nunca mudam: o BOT só responde quando `key.fromMe = false`, nunca inicia conversa,
e o PostgreSQL é a fonte de verdade (o n8n consulta o back-end). Ver [docs/arquitetura.md](docs/arquitetura.md).
