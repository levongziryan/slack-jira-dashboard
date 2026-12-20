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
  # Раз в месяц бэкап восстанавливается на временной базе (около 20 секунд). Неудача видна в журнале ошибок дашборда.
  if [ "$(date +%d)" = 01 ] && ! bash deploy/restore-check.sh "$FILE"; then
    docker compose -f docker-compose.prod.yml exec -T db psql -q -U dashboard -d dashboard <<'SQL' || true
INSERT INTO "ErrorLog" ("id", "userId", "source", "message")
SELECT gen_random_uuid()::text, "id", 'сервер: проверка бэкапа', 'Ежемесячная проверка восстановления не прошла. Подробности в /var/log/dashboard-backup.log' FROM "User" ORDER BY "createdAt" LIMIT 1;
SQL
  fi
  ls -1t backups/daily_*.dump 2>/dev/null | tail -n +8 | xargs -r rm -f
} >> "$LOG" 2>&1
tail -n 500 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
