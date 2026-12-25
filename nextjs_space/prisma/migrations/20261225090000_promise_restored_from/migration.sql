-- Пользователь вернул скрытое предложение: из какого статуса (held или answered). По отметке видно, где ошибаются правила.
ALTER TABLE "Promise" ADD COLUMN "restoredFrom" TEXT NOT NULL DEFAULT '';
