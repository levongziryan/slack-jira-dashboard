-- Фоновые задачи обновления: состояние переживает перезапуск приложения. Идемпотентно.
CREATE TABLE IF NOT EXISTS "Job" (
  "id"         TEXT NOT NULL,
  "userId"     TEXT NOT NULL,
  "kind"       TEXT NOT NULL,
  "status"     TEXT NOT NULL,
  "startedAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" TIMESTAMP(3),
  "httpStatus" INTEGER,
  "result"     TEXT,
  "error"      TEXT,
  CONSTRAINT "Job_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Job_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "Job_userId_kind_status_idx" ON "Job"("userId", "kind", "status");
CREATE INDEX IF NOT EXISTS "Job_startedAt_idx" ON "Job"("startedAt");
