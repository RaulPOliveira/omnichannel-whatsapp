#!/bin/sh
# Agenda o backup no cron do BusyBox e mantém o container em primeiro plano.
set -eu
echo "${BACKUP_CRON} /usr/local/bin/backup.sh >> /proc/1/fd/1 2>&1" > /etc/crontabs/root
echo "Backup agendado: ${BACKUP_CRON} (${TZ})"
exec crond -f -l 8
