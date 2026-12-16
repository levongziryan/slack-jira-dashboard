#!/usr/bin/env bash
# Автодеплой на VPS: cron раз в минуту запускает копию /usr/local/bin/dashboard-autodeploy.sh.
# Если в master новый коммит и GitHub Actions уже опубликовал его образ, сервер:
# делает бэкап базы, обновляет код (compose-файл и SQL), подтягивает образ и перезапускает app.
# Пока образа нет (сборка идёт или упала), ничего не делает. Лог: /var/log/dashboard-autodeploy.log
set -uo pipefail
exec 9>/var/lock/dashboard-deploy.lock
flock -n 9 || exit 0

DIR=/opt/dashboard
IMAGE=ghcr.io/levongziryan/slack-jira-dashboard
LOG=/var/log/dashboard-autodeploy.log
cd "$DIR" || exit 1

REMOTE=$(git ls-remote origin refs/heads/master 2>/dev/null | cut -c1-40)
[ -n "$REMOTE" ] || exit 0
CURRENT=$(cat .deployed-sha 2>/dev/null || true)
[ "$REMOTE" = "$CURRENT" ] && exit 0
# образа для этого коммита ещё нет: ждём следующего запуска
docker pull -q "$IMAGE:$REMOTE" >/dev/null 2>&1 || exit 0

{
  echo "=== $(date '+%F %T') деплой ${REMOTE:0:7} (было ${CURRENT:0:7}) ==="
  set -a; . ./.env; set +a
  TS=$(date +%F_%H%M%S)
  if ! docker compose -f docker-compose.prod.yml exec -T db pg_dump -U dashboard -Fc dashboard > "backups/vps_$TS.dump"; then
    echo "ОШИБКА: бэкап не сделан, деплой отменён"; rm -f "backups/vps_$TS.dump"; exit 1
  fi
  git fetch -q origin master && git reset -q --hard "$REMOTE"
  cp deploy/docker-compose.prod.yml docker-compose.prod.yml
  # сам скрипт обновляется из репозитория (install создаёт новый файл, текущий запуск не ломается)
  install -m 755 deploy/autodeploy.sh /usr/local/bin/dashboard-autodeploy.sh
  install -m 755 deploy/backup.sh /usr/local/bin/dashboard-backup.sh
  crontab -l 2>/dev/null | grep -q dashboard-backup || (crontab -l 2>/dev/null; echo '30 3 * * * /usr/local/bin/dashboard-backup.sh') | crontab -
  docker tag "$IMAGE:$REMOTE" dashboard-app:current
  docker compose -f docker-compose.prod.yml up -d --no-build app
  for i in $(seq 1 30); do
    code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/login || true)
    [ "$code" = "200" ] && break
    sleep 2
  done
  echo "/login: $code"
  if [ "$code" = "200" ]; then
    echo "$REMOTE" > .deployed-sha
    echo "готово"
  else
    echo "ОШИБКА: приложение не ответило 200 после деплоя"
  fi
  # старые образы из GHCR: оставить 3 последних
  docker images "$IMAGE" --format '{{.Repository}}:{{.Tag}}' | grep -v ':latest$' | tail -n +4 | xargs -r docker rmi >/dev/null 2>&1 || true
} >> "$LOG" 2>&1
tail -n 1000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
