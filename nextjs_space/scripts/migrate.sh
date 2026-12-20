#!/bin/sh
# Схема базы при старте контейнера: prisma migrate deploy.
# База, созданная до перехода на миграции (в том числе восстановленная из старого бэкапа), сначала
# доводится прежними SQL-файлами, затем базовая миграция отмечается применённой. Данные не меняются.
set -e
cd "$(dirname "$0")/.."
STATE=$(node scripts/db-state.cjs)
echo "[migrate] состояние базы: $STATE"
if [ "$STATE" = legacy ]; then
  for f in prisma/legacy-sql/*.sql; do
    npx --no-install prisma db execute --file "$f" --schema prisma/schema.prisma
  done
  npx --no-install prisma migrate resolve --applied 0_init
fi
npx --no-install prisma migrate deploy
