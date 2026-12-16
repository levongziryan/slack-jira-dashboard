#!/usr/bin/env bash
# Выкладка на VPS из GitHub (ветка master). Код берётся из git на сервере, а не из локальной папки.
# На сервере в /opt/dashboard лежит клон репозитория, .env и backups/ в git не входят.
# Запуск с Mac: bash deploy/push.sh
set -euo pipefail

HOST="${HOST:-root@5.188.17.151}"
REMOTE_DIR="/opt/dashboard"
SSH="ssh -o StrictHostKeyChecking=accept-new"
TS="$(date +%Y-%m-%d_%H%M%S)"

echo "VPS: бэкап базы, обновление кода до origin/master, пересборка приложения"
$SSH "$HOST" "REMOTE_DIR=$REMOTE_DIR TS=$TS bash -s" <<'REMOTE'
set -euo pipefail
cd "$REMOTE_DIR"
mkdir -p backups
if docker compose -f docker-compose.prod.yml exec -T db pg_dump -U dashboard -Fc dashboard > "backups/vps_$TS.dump" </dev/null && [ -s "backups/vps_$TS.dump" ]; then
  echo "  бэкап: $REMOTE_DIR/backups/vps_$TS.dump"
else
  rm -f "backups/vps_$TS.dump"
  echo "СТОП: бэкап базы не удался, выкладка отменена"; exit 1
fi
echo "  очистка Docker перед сборкой (неиспользуемые образы и кэш сборки, тома с базой не трогаются)"
docker image prune -af >/dev/null 2>&1 || true
docker builder prune -af >/dev/null 2>&1 || true
echo "  диск: $(df -h / | tail -n 1 | awk '{print $3" занято, свободно "$4" ("$5")"}')"
git fetch -q origin master
git reset -q --hard origin/master
cp deploy/docker-compose.prod.yml docker-compose.prod.yml
docker compose -f docker-compose.prod.yml up -d --build app </dev/null
# автодеплой не будет пересобирать этот же коммит
git rev-parse HEAD > .deployed-sha
echo "Версия на сервере: $(git rev-parse --short HEAD) $(git log -1 --format=%s)"
REMOTE
echo "Готово: VPS обновлён из master"
