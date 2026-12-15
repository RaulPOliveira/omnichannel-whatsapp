# Backup e restauração

## O que é salvo

Todo dia às 02:30 (horário de Brasília, `BACKUP_CRON`), o container `backup` grava em
`BACKUP_HOST_DIR/daily/<data_hora>/`:

| Arquivo | Conteúdo |
| --- | --- |
| `omnichannel.dump`, `n8n.dump`, `evolution.dump` | `pg_dump` formato custom de cada banco (verificado com `pg_restore --list`) |
| `globals.sql` | Usuários e permissões do PostgreSQL |
| `n8n_data.tar.gz` | Pasta do n8n (configuração, chave) |
| `evolution_instances.tar.gz` | Sessões do WhatsApp (evita ler o QR Code de novo) |
| `media_data.tar.gz` | Anexos das conversas |

Com `BACKUP_ENCRYPTION_RECIPIENT` preenchido, cada arquivo vira `.age` (criptografado).
Retenção: `BACKUP_KEEP_DAILY` diários (padrão 7) e `BACKUP_KEEP_WEEKLY` semanais, aos domingos (padrão 4).
O health check do container `backup` fica `unhealthy` se o último backup tiver mais de 26 horas.

## Chave de criptografia (fazer uma vez, FORA do servidor)

```bash
# em qualquer computador com Docker, depois de "docker compose build backup":
docker run --rm --entrypoint age-keygen -v "$PWD:/k" omnichannel/backup:1 -o /k/backup.key
```

- A linha `# public key: age1...` vai em `BACKUP_ENCRYPTION_RECIPIENT` no `.env` do servidor.
- O arquivo `backup.key` (chave privada) **não fica no servidor**: guarde no gerenciador de senhas e numa
  cópia offline. Sem ele, os backups criptografados não podem ser abertos.

## Cópia para o HD externo

Semanalmente (ou conforme sua rotina), copie a pasta para o HD externo e desconecte-o:

```bash
rsync -a --delete /srv/omnichannel-backups/ /media/hd-externo/omnichannel-backups/
```

Mantenha o HD externo longe do computador (incêndio, furto). Ideal: dois HDs em rodízio.

## Backup manual (antes de atualizar)

```bash
cd /opt/omnichannel/infra
docker compose exec backup backup.sh
```

## Restauração

1. Pare quem escreve nos bancos:
   `docker compose stop api worker n8n evolution`
2. Restaure cada banco (argumentos: arquivo, banco, dono):

   ```bash
   D=/backups/daily/2026-12-15_0230      # pasta escolhida (caminho DENTRO do container)
   docker compose run --rm --entrypoint restore.sh backup $D/omnichannel.dump omnichannel omnichannel
   docker compose run --rm --entrypoint restore.sh backup $D/n8n.dump n8n n8n
   docker compose run --rm --entrypoint restore.sh backup $D/evolution.dump evolution evolution
   ```

   Backups criptografados (`.age`): monte a chave privada e informe o caminho:

   ```bash
   docker compose run --rm -v /caminho/da/chave:/keys:ro -e AGE_IDENTITY=/keys/backup.key \
     --entrypoint restore.sh backup $D/omnichannel.dump.age omnichannel omnichannel
   ```
3. Se precisar, restaure os volumes (exemplo: sessões do WhatsApp):

   ```bash
   docker compose stop evolution
   docker run --rm -v omnichannel_evolution_instances:/dest -v /srv/omnichannel-backups:/b alpine \
     sh -c 'rm -rf /dest/* && tar -xzf /b/daily/<data>/evolution_instances.tar.gz -C /dest'
   ```
   (Arquivos `.age`: descriptografe antes com `age -d -i backup.key -o arquivo.tar.gz arquivo.tar.gz.age`.)
4. Suba tudo: `docker compose --profile app up -d` e confira `docker compose ps`.

O `N8N_ENCRYPTION_KEY` e o `APP_ENCRYPTION_KEY` precisam ser os mesmos da época do backup.

## Teste mensal

Uma vez por mês, restaure o backup mais recente num computador de teste e confira se o painel abre
com os dados. Backup não testado não é backup.

Este procedimento foi testado na Fase 2 (15/12/2026): backup simples e criptografado, exclusão de
dados e restauração com os dados de volta.
