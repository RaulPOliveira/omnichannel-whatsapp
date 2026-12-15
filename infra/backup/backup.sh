#!/bin/sh
# Backup lógico (pg_dump formato custom) de cada banco + cópia dos volumes de dados.
# Rotação: BACKUP_KEEP_DAILY diários e BACKUP_KEEP_WEEKLY semanais (domingo).
set -eu
STAMP=$(date +%Y-%m-%d_%H%M)
DEST=/backups/daily/$STAMP
mkdir -p "$DEST"

encrypt() {  # criptografa com age se houver chave pública configurada
  if [ -n "${BACKUP_ENCRYPTION_RECIPIENT:-}" ]; then
    age -r "$BACKUP_ENCRYPTION_RECIPIENT" -o "$1.age" "$1" && rm -f "$1"
  fi
}

for db in $BACKUP_DATABASES; do
  echo "[backup] pg_dump $db"
  pg_dump --format=custom --compress=9 --no-owner --dbname="$db" --file="$DEST/$db.dump"
  pg_restore --list "$DEST/$db.dump" > /dev/null   # verificação: o arquivo é legível
  encrypt "$DEST/$db.dump"
done
pg_dumpall --globals-only > "$DEST/globals.sql" && encrypt "$DEST/globals.sql"

for vol in n8n_data evolution_instances media_data; do
  echo "[backup] volume $vol"
  tar -czf "$DEST/$vol.tar.gz" -C "/volumes/$vol" .
  encrypt "$DEST/$vol.tar.gz"
done

# cópia semanal aos domingos
if [ "$(date +%u)" = "7" ]; then
  mkdir -p /backups/weekly && cp -r "$DEST" "/backups/weekly/$STAMP"
fi

# rotação
ls -1dt /backups/daily/*  2>/dev/null | tail -n +$((BACKUP_KEEP_DAILY + 1))  | xargs -r rm -rf
ls -1dt /backups/weekly/* 2>/dev/null | tail -n +$((BACKUP_KEEP_WEEKLY + 1)) | xargs -r rm -rf

touch /backups/.last_success
echo "[backup] concluído: $DEST"
