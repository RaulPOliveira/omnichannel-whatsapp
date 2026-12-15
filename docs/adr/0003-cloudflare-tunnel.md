# ADR 0003 — Back-end exposto por Cloudflare Tunnel

- Status: aceito (15/12/2026)
- Alternativas avaliadas: Tailscale Funnel (sem domínio, com limites de banda), portas 80/443 abertas
  no roteador com Caddy e Let's Encrypt (exige IP fixo ou DNS dinâmico e expõe o computador).
- Decisão: container `cloudflared` com túnel gerenciado pelo painel da Cloudflare; domínio próprio na
  Cloudflare; hostnames `API_DOMAIN` e `N8N_DOMAIN` apontando para o Caddy interno; editor do n8n
  protegido pelo Cloudflare Access.
- Consequências: nenhuma porta de entrada aberta; HTTPS e proteção contra ataques na borda da Cloudflare;
  dependência da Cloudflare para o acesso externo (o processamento de mensagens do WhatsApp continua
  funcionando mesmo se o túnel cair, pois não passa por ele).
