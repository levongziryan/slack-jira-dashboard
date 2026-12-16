#!/usr/bin/env bash
# Ежедневный бэкап базы: дамп на сервере (7 последних в backups/daily_*.dump)
# и копия на Google Диск через Apps Script дашборда (scripts/backup-upload.cjs).
# cron: 30 3 * * * /usr/local/bin/dashboard-backup.sh   Лог: /var/log/dashboard-backup.log
set -uo pipefail
cd /opt/dashboard || exit 1
LOG=/var/log/dashboard-backup.log
{
  echo "=== $(date '+%F %T') ==="
  set -a; . ./.env; set +a
  NAME="dashboard_$(date +%F_%H%M).dump"
  FILE="backups/daily_$(date +%F_%H%M).dump"
  if docker compose -f docker-compose.prod.yml exec -T db pg_dump -U dashboard -Fc dashboard > "$FILE" && [ -s "$FILE" ]; then
    echo "дамп: $FILE $(du -h "$FILE" | cut -f1)"
    docker exec -i dashboard-app-1 node scripts/backup-upload.cjs "$NAME" < "$FILE" || echo "ОШИБКА загрузки на Google Диск"
  else
    echo "ОШИБКА: дамп не сделан"; rm -f "$FILE"
  fi
  ls -1t backups/daily_*.dump 2>/dev/null | tail -n +8 | xargs -r rm -f
} >> "$LOG" 2>&1
tail -n 500 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
