-- Дата выполнения обещания: для блока «Обещания за период» в недельном отчёте. Идемпотентно.
-- Дату ставит триггер, поэтому она верна при любом способе закрытия: кнопка, ✅ в Slack,
-- ссылка из сообщения, перенос из «Отложенных».
ALTER TABLE "Promise" ADD COLUMN IF NOT EXISTS "completedAt" TIMESTAMP(3);

-- Уже выполненные до появления поля: дата последнего изменения, точнее данных нет.
UPDATE "Promise" SET "completedAt" = "updatedAt" WHERE "status" = 'completed' AND "completedAt" IS NULL;

CREATE OR REPLACE FUNCTION promise_set_completed_at() RETURNS trigger AS $$
BEGIN
  IF NEW."status" = 'completed' THEN
    IF TG_OP = 'INSERT' OR OLD."status" IS DISTINCT FROM 'completed' OR NEW."completedAt" IS NULL THEN
      NEW."completedAt" := COALESCE(CASE WHEN TG_OP = 'INSERT' THEN NEW."completedAt" END, CURRENT_TIMESTAMP);
    END IF;
  ELSE
    NEW."completedAt" := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "Promise_completedAt" ON "Promise";
CREATE TRIGGER "Promise_completedAt" BEFORE INSERT OR UPDATE ON "Promise"
  FOR EACH ROW EXECUTE FUNCTION promise_set_completed_at();

CREATE INDEX IF NOT EXISTS "Promise_userId_completedAt_idx" ON "Promise"("userId", "completedAt");
