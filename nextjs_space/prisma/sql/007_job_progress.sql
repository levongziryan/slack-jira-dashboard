-- Прогресс фоновой задачи (например, «статусы 5 из 20»), виден в браузере во время работы. Идемпотентно.
ALTER TABLE "Job" ADD COLUMN IF NOT EXISTS "progress" TEXT;
