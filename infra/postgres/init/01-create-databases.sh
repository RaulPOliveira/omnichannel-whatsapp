#!/bin/sh
# Executado UMA vez, na primeira inicialização do volume do PostgreSQL.
# Cria um banco e um usuário para cada serviço (privilégio mínimo).
set -eu

create_db() {
  db="$1"; user="$2"; pass="$3"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
    -v db="$db" -v user="$user" -v pass="$pass" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'user', :'pass') \gexec
SELECT format('CREATE DATABASE %I OWNER %I ENCODING ''UTF8''', :'db', :'user') \gexec
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', :'db') \gexec
SQL
}

create_db "$APP_DB_NAME"       "$APP_DB_USER"       "$APP_DB_PASSWORD"
create_db "$N8N_DB_NAME"       "$N8N_DB_USER"       "$N8N_DB_PASSWORD"
create_db "$EVOLUTION_DB_NAME" "$EVOLUTION_DB_USER" "$EVOLUTION_DB_PASSWORD"
