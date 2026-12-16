# Бэкап и восстановление базы

Ежедневно в 03:30 сервер делает дамп базы (`deploy/backup.sh`):
- 7 последних дампов лежат на сервере в `/opt/dashboard/backups/daily_*.dump` (без шифрования);
- копия уходит на Google Диск в папку «Dashboard backups» (30 последних), зашифрованная паролем
  из настройки «Пароль шифрования бэкапа» (Подключения → Google-таблица).

Пароль хранится в дашборде, но если сервер потерян, понадобится ваша копия пароля:
сохраните его в менеджере паролей.

## Расшифровать файл с Диска (Mac, терминал)

```
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 \
  -in dashboard_2026-12-17_0330.dump.enc -out dashboard.dump
```

## Восстановить в базу

```
docker compose -f docker-compose.prod.yml exec -T db \
  pg_restore -U dashboard -d dashboard --clean --if-exists < dashboard.dump
```
