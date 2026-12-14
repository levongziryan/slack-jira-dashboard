#!/usr/bin/env bash
# Выкатывает актуальную ветку master на сервер и проверяет, что сайт отвечает.
# Код на сервер идёт из GitHub (см. push.sh), локальные файлы не копируются.
# Использование: bash deploy/server-up.sh
set -euo pipefail
cd "$(dirname "$0")/.."
HOST="root@5.188.17.151"
URL="https://5-188-17-151.sslip.io/login"

REMOTE_HEAD="$(git ls-remote origin master 2>/dev/null | cut -c1-7 || true)"
echo "master на GitHub: ${REMOTE_HEAD:-?}"

# место на диске сервера: при заполнении больше 80% сначала чистка
USED=$(ssh -o StrictHostKeyChecking=accept-new "$HOST" "df --output=pcent / | tail -n 1 | tr -dc 0-9" </dev/null || echo 0)
echo "Диск сервера занят на ${USED}%"
if [ "${USED:-0}" -ge 80 ]; then
  echo "Чищу образы Docker..."
  ssh "$HOST" "docker image prune -af >/dev/null; docker builder prune -af >/dev/null; df -h / | tail -n 1" </dev/null
fi

bash "$(dirname "$0")/push.sh"

SERVER_HEAD="$(ssh "$HOST" "git -C /opt/dashboard rev-parse --short=7 HEAD" </dev/null || echo ?)"
if [ -n "$REMOTE_HEAD" ] && [ "$SERVER_HEAD" != "$REMOTE_HEAD" ]; then
  echo "ВНИМАНИЕ: на сервере $SERVER_HEAD, на GitHub master $REMOTE_HEAD"
fi

CODE=000
for i in $(seq 1 20); do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' "$URL" || echo 000)
  [ "$CODE" = "200" ] && break
  sleep 3
done
if [ "$CODE" = "200" ]; then echo "OK: сервер на $SERVER_HEAD, $URL отвечает 200"; else echo "FAIL: $URL ответил $CODE"; ssh "$HOST" "cd /opt/dashboard && docker compose -f docker-compose.prod.yml logs --tail=40 app" </dev/null; exit 1; fi
