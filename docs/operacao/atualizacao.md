# Atualização dos serviços

As versões ficam fixadas em `infra/docker-compose.yml` (nunca `latest`). Atualize **um serviço por vez**.

1. Leia as notas da nova versão. Atenção especial:
   - **Evolution API**: a linha 2.4 exige ativação de licença (endpoints retornam 503 `LICENSE_REQUIRED`).
     Não atualizar para 2.4 sem decisão.
   - **n8n**: confira a página de *breaking changes* da versão.
   - **PostgreSQL**: só versões 18.x por este procedimento (troca de versão maior exige dump/restauração).
2. Backup manual: `docker compose exec backup backup.sh`
3. Edite a tag da imagem no `docker-compose.yml` e registre a mudança no Git.
4. Aplique:

   ```bash
   docker compose pull <servico>
   docker compose up -d <servico>
   docker compose logs -f <servico>    # até ficar estável
   docker compose ps                   # healthy
   ```
5. Teste o caminho crítico: mensagem recebida aparece no painel; BOT responde ou não conforme as chaves;
   envio manual funciona.
6. Se algo falhar: volte a tag anterior, `docker compose up -d <servico>` e, se houve migração de banco,
   restaure o backup do passo 2.

## Aplicação (api e worker)

```bash
cd /opt/omnichannel && git pull
cd infra && docker compose --profile app build api
docker compose --profile app up -d api worker
```

As migrações do banco (`prisma migrate deploy`) rodam na subida da api (a partir da Fase 4).
