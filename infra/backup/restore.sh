#!/bin/sh
# Restaura UM banco a partir de um arquivo .dump (ou .dump.age).
# Uso (com a aplicação parada):
#   docker compose stop api worker n8n evolution
#   docker compose run --rm --entrypoint restore.sh backup /backups/daily/2026-12-15_0230/omnichannel.dump omnichannel omnichannel
# Argumentos: arquivo, banco, usuário dono do banco
#   docker compose up -d
# Para arquivos .age, monte a chave privada e defina AGE_IDENTITY=/caminho/da/chave.
set -eu
FILE="$1"; DB="$2"; OWNER="${3:-$2}"
if [ "${FILE%.age}" != "$FILE" ]; then
  age -d -i "${AGE_IDENTITY:?defina AGE_IDENTITY}" -o /tmp/restore.dump "$FILE"; FILE=/tmp/restore.dump
fi
echo "Restaurando $FILE em $DB (os dados atuais desse banco serão substituídos)"
pg_restore --clean --if-exists --no-owner --role="$OWNER" --dbname="$DB" "$FILE"
echo "Concluído."
