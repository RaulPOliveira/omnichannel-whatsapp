# Instalação no computador dedicado (Ubuntu Server 26.04 LTS)

Tempo estimado: 1 a 2 horas. Requer acesso de administrador (sudo).

## 1. Preparar o computador

- **BIOS/UEFI:** ativar "Restore on AC Power Loss" = *Power On*, para religar sozinho após queda de energia.
- **Nobreak** ligado ao computador e ao roteador.
- Instalar o **Ubuntu Server 26.04 LTS** (64 bits). Na instalação, marcar **criptografia de disco (LUKS)**
  — exigência de segurança/LGPD. Guarde a senha do disco num local seguro.
  > Com o disco criptografado, após uma queda de energia o computador pede a senha do disco ao ligar.
  > Se isso for inviável, use desbloqueio automático por TPM (`systemd-cryptenroll --tpm2-device=auto`).
- Fuso horário: `sudo timedatectl set-timezone America/Sao_Paulo`
- Atualizações de segurança automáticas: `sudo apt install unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades`

## 2. Instalar o Docker Engine (repositório oficial)

Siga a página oficial <https://docs.docker.com/engine/install/ubuntu/> — seção *Install using the apt repository*
(pacotes `docker-ce`, `docker-ce-cli`, `containerd.io`, `docker-buildx-plugin`, `docker-compose-plugin`).
Depois:

```bash
sudo systemctl enable --now docker containerd   # Docker sobe junto com o sistema
sudo docker run --rm hello-world                 # teste
docker compose version                           # precisa ser a v2 ou superior (plugin)
```

Não use o pacote `docker.io` do Ubuntu nem o Docker via Snap.

## 3. Disco de backup

Monte o segundo disco (ou o HD externo) em `/srv/omnichannel-backups` com entrada no `/etc/fstab`
usando o UUID (`sudo blkid` mostra o UUID) e a opção `nofail`, para o sistema subir mesmo sem o disco:

```
UUID=<uuid-do-disco>  /srv/omnichannel-backups  ext4  defaults,nofail  0  2
```

## 4. Baixar o projeto e configurar

```bash
sudo mkdir -p /opt/omnichannel && sudo chown $USER /opt/omnichannel
git clone <url-do-repositorio> /opt/omnichannel
cd /opt/omnichannel/infra
cp .env.example .env
chmod 600 .env
```

Gere um segredo para **cada** valor `TROQUE_...` do `.env`:

```bash
sed -i "s/TROQUE_openssl_rand_hex_32/__GERAR__/" .env
while grep -q __GERAR__ .env; do sed -i "0,/__GERAR__/s//$(openssl rand -hex 32)/" .env; done
```

Preencha também `PANEL_URL`, `API_DOMAIN`, `N8N_DOMAIN` e `CLOUDFLARE_TUNNEL_TOKEN`
(ver [cloudflare-tunnel.md](cloudflare-tunnel.md)) e `BACKUP_ENCRYPTION_RECIPIENT`
(ver [backup-e-restauracao.md](backup-e-restauracao.md)).

**Guarde fora do computador** (gerenciador de senhas): `N8N_ENCRYPTION_KEY`, `APP_ENCRYPTION_KEY`
e a chave privada do backup. Sem elas, um backup não pode ser totalmente restaurado.

## 5. Subir

```bash
docker compose up -d                 # infraestrutura
docker compose ps                    # aguarde todos "healthy" (1 a 2 minutos)
```

A partir da Fase 3, suba também o back-end (api e worker), que é construído no próprio computador:

```bash
docker compose --profile app up -d --build
```

A API aplica as migrações do banco sozinha ao iniciar. Próximos passos: [conectar-numero.md](conectar-numero.md).

## 6. Conferir

| Teste | Esperado |
| --- | --- |
| `docker compose ps` | Todos `healthy` |
| `sudo reboot` e, após religar, `docker compose ps` | Todos voltam sozinhos, `healthy` |
| `docker compose exec backup backup.sh` | Termina com `[backup] concluído` e cria a pasta do dia em `/srv/omnichannel-backups/daily` |
| Firewall: `sudo ufw allow OpenSSH && sudo ufw enable` | Só SSH liberado (o túnel não precisa de portas de entrada) |

## Observações

- Nenhum container publica portas. O acesso externo chega só pelo Cloudflare Tunnel; PostgreSQL,
  Redis e Evolution API não são acessíveis de fora.
- Os logs dos containers podem conter dados sensíveis (o script de partida da Evolution imprime a
  URL do banco). Restrinja o acesso ao servidor e ao grupo `docker` aos administradores.
