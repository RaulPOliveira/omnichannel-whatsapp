#!/bin/sh
# Aplica as migrações do banco antes de subir a API (somente quando RUN_MIGRATIONS=true).
# O worker não roda migrações: ele sobe depois que a API está saudável.
set -eu

if [ "${RUN_MIGRATIONS:-false}" = "true" ]; then
  echo "[entrypoint] aplicando migrações do banco (prisma migrate deploy)"
  (cd /app/packages/db && node node_modules/prisma/build/index.js migrate deploy)
fi

exec "$@"
