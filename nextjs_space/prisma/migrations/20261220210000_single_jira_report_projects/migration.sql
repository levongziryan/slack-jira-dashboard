-- «Отчёт Jira» и «Статусы» стали одной вкладкой с одной настройкой проектов JIRA_REPORT_PROJECTS.
-- Заданы обе: значения складываются (повторы убирает приложение). Задана одна: берётся она.
UPDATE "UserSetting" r SET "value" = r."value" || ', ' || s."value"
FROM "UserSetting" s
WHERE r."userId" = s."userId" AND r."key" = 'JIRA_REPORT_PROJECTS' AND s."key" = 'JIRA_STATUS_PROJECTS';

DELETE FROM "UserSetting" s USING "UserSetting" r
WHERE r."userId" = s."userId" AND r."key" = 'JIRA_REPORT_PROJECTS' AND s."key" = 'JIRA_STATUS_PROJECTS';

UPDATE "UserSetting" SET "key" = 'JIRA_REPORT_PROJECTS' WHERE "key" = 'JIRA_STATUS_PROJECTS';

-- Колонка «рынок» в Google-таблице раньше была зашита в код. У кого таблица подключена, значение остаётся прежним.
INSERT INTO "UserSetting" ("userId", "key", "value", "updatedAt")
SELECT "userId", 'SHEETS_MARKET', 'BY', CURRENT_TIMESTAMP FROM "UserSetting" WHERE "key" = 'SHEETS_WEBHOOK_URL'
ON CONFLICT DO NOTHING;
