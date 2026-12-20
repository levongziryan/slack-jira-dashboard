-- Журнал ошибок системы. Идемпотентно.
CREATE TABLE IF NOT EXISTS "ErrorLog" (
  "id"        TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "source"    TEXT NOT NULL,
  "message"   TEXT NOT NULL,
  "details"   TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ErrorLog_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ErrorLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ErrorLog_userId_createdAt_idx" ON "ErrorLog"("userId", "createdAt");
