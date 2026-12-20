#!/usr/bin/env bash
# Проверка восстановления из бэкапа: restore-check.sh [файл.dump], по умолчанию последний ежедневный.
# Поднимает временную базу и приложение в отдельной сети без выхода наружу, рабочие контейнеры и данные
# не трогает, за собой убирает только свои контейнеры. Секреты не печатаются.
# Проверяет: дамп восстанавливается, миграции проходят, число строк не изменилось, секреты
# расшифровываются текущим ключом, приложение отвечает. Описание: docs/backup-restore.md
set -euo pipefail
DIR=${DIR:-/opt/dashboard}
IMAGE=${IMAGE:-dashboard-app:current}
# Дополнительные параметры docker run для приложения, нужны только при проверке новой версии.
read -ra EXTRA <<< "${EXTRA_ARGS:-}"
DUMP=${1:-$(ls -1t "$DIR"/backups/daily_*.dump 2>/dev/null | head -1)}
[ -s "${DUMP:-}" ] || { echo "ОШИБКА: дамп не найден"; exit 1; }

ID=restore-check-$$
PASS=$(openssl rand -hex 16)
URL="postgresql://dashboard:$PASS@$ID-db:5432/dashboard"
cleanup() { docker rm -f "$ID-app" "$ID-db" >/dev/null 2>&1 || true; docker network rm "$ID" >/dev/null 2>&1 || true; }
trap cleanup EXIT
psql() { docker exec -i "$ID-db" psql -U dashboard -d dashboard -qAt -v ON_ERROR_STOP=1; }
counts() {
  psql <<'SQL'
SELECT tablename || ' ' || (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I', tablename), false, true, '')))[1]
FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY 1;
SQL
}

echo "дамп: $DUMP ($(du -h "$DUMP" | cut -f1))"
docker network create --internal "$ID" >/dev/null
docker run -d --name "$ID-db" --network "$ID" --memory 256m -e POSTGRES_USER=dashboard -e POSTGRES_PASSWORD="$PASS" -e POSTGRES_DB=dashboard \
  postgres:17-alpine >/dev/null
# по TCP база отвечает только после завершения начальной настройки
for _ in $(seq 60); do docker exec "$ID-db" pg_isready -q -h 127.0.0.1 -U dashboard && break; sleep 0.5; done
docker exec -i "$ID-db" pg_restore -U dashboard -d dashboard --no-owner --exit-on-error < "$DUMP"
BEFORE=$(counts)
echo "восстановлено, таблиц: $(wc -l <<< "$BEFORE")"

docker run --rm --network "$ID" --memory 400m "${EXTRA[@]}" -e DATABASE_URL="$URL" --entrypoint sh "$IMAGE" scripts/migrate.sh 2>&1 | grep -E '^\[migrate\]|rror|applied|pending' || true
[ "$(psql <<< "SELECT count(*) > 0 FROM \"_prisma_migrations\" WHERE finished_at IS NOT NULL")" = t ] || { echo "ОШИБКА: миграции не применены"; exit 1; }
AFTER=$(counts)
# миграция может добавить строки и таблицы, но не потерять
LOST=$(awk 'NR==FNR {after[$1]=$2; next} !($1 in after) || after[$1] < $2 {print $1 ": было " $2 ", стало " ($1 in after ? after[$1] : "нет таблицы")}' <(echo "$AFTER") <(echo "$BEFORE"))
[ -z "$LOST" ] || { echo "ОШИБКА: после миграций пропали строки:"; echo "$LOST"; exit 1; }
echo "миграции прошли, строки на месте: $(awk '{n+=$2} END {print n}' <<< "$AFTER")"

( set -a; . "$DIR/.env"; set +a
  docker run --rm --network "$ID" --memory 300m "${EXTRA[@]}" -e DATABASE_URL="$URL" -e SETTINGS_ENCRYPTION_KEY -e NEXTAUTH_SECRET --entrypoint node "$IMAGE" scripts/check-secrets.cjs
) || { echo "ОШИБКА: секреты не расшифровываются ключом из .env"; exit 1; }

# Приложение запускается со случайными ключами: токены пользователей ему недоступны.
docker run -d --name "$ID-app" --network "$ID" --memory 500m "${EXTRA[@]}" -e DATABASE_URL="$URL" -e NEXTAUTH_SECRET="$PASS" -e NEXTAUTH_URL=http://localhost:3000 \
  -e AUTH_TRUST_HOST=true "$IMAGE" sh -c "sh scripts/migrate.sh && npm run start" >/dev/null
CODE=
for _ in $(seq 90); do
  CODE=$(docker exec "$ID-app" node -e "fetch('http://127.0.0.1:3000/login').then(r=>console.log(r.status)).catch(()=>console.log(0))" 2>/dev/null || true)
  [ "$CODE" = 200 ] && break
  sleep 1
done
[ "$CODE" = 200 ] || { echo "ОШИБКА: приложение не ответило"; docker logs --tail 30 "$ID-app"; exit 1; }
echo "приложение отвечает: 200"
echo "OK: бэкап пригоден для восстановления"
