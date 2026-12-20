-- Задача Jira, связанная с обещанием: создана из него или указана вручную. Пусто: ключ ищется в тексте.
ALTER TABLE "Promise" ADD COLUMN "jiraKey" TEXT NOT NULL DEFAULT '';
