# Cloudflare Tunnel: como o painel na Vercel chega ao back-end

O container `cloudflared` abre uma conexão **de saída** do computador até a Cloudflare. Nenhuma
porta é aberta no roteador e o IP pode ser dinâmico. O HTTPS termina na Cloudflare; dentro do
computador o tráfego segue em HTTP pela rede Docker até o Caddy, que roteia por domínio.

```
Navegador / Vercel ──HTTPS──> Cloudflare ──túnel──> cloudflared ──> caddy ──> api:3001
                                                                       └──> n8n:5678 (Cloudflare Access)
```

## Pré-requisitos

- Um domínio seu com os **nameservers apontando para a Cloudflare** (plano Free serve).
- Conta no Cloudflare Zero Trust (o plano gratuito atende até 50 usuários no Access).

## Passo a passo (feito uma vez, no painel da Cloudflare)

1. **Zero Trust → Networks → Tunnels → Create a tunnel**, tipo *Cloudflared*, nome `omnichannel`.
2. Na etapa de instalação, escolha *Docker* e copie **somente o token** (o texto longo após `--token`).
   Cole em `CLOUDFLARE_TUNNEL_TOKEN` no `infra/.env`. Não rode o comando `docker run` sugerido:
   o container já está no nosso Compose.
3. Em **Public hostnames**, crie dois:

   | Subdomínio | Serviço |
   | --- | --- |
   | `api.suaempresa.com.br` (= `API_DOMAIN`) | `HTTP` → `caddy:80` |
   | `n8n.suaempresa.com.br` (= `N8N_DOMAIN`) | `HTTP` → `caddy:80` |

4. **Proteja o n8n** em *Zero Trust → Access → Applications → Add → Self-hosted*:
   domínio `n8n.suaempresa.com.br`, política *Allow* apenas para os e-mails dos administradores
   (login por código enviado ao e-mail). Sem isso, a tela de login do n8n fica exposta na internet.
5. Em *SSL/TLS* do domínio, deixe o modo **Full** e ative *Always Use HTTPS*.
6. Suba: `docker compose up -d` e confira `docker compose ps` (cloudflared `healthy`).
   No painel da Cloudflare o túnel aparece como *Healthy*.

## Conferir

| Teste | Esperado |
| --- | --- |
| `https://API_DOMAIN/health` | Resposta da API (a partir da Fase 4) |
| `https://API_DOMAIN/internal/v1/...` e `/webhooks/...` | 404: rotas internas nunca são públicas |
| `https://N8N_DOMAIN` | Tela de login da Cloudflare Access antes do n8n |

## Observações

- O token do túnel é um segredo: quem o tiver pode se passar pelo seu servidor. Se vazar, gere outro
  no painel (*Refresh token*) e atualize o `.env`.
- A Evolution API **não** é publicada: os webhooks do WhatsApp chegam por dentro da rede Docker.
- `cloudflared` está fixado em `2026.12.0`. Atualize como os demais serviços (`atualizacao.md`).
