-- Причина отклонения предложения, автор сообщения и правила "не предлагать". Идемпотентно.
ALTER TABLE "Promise" ADD COLUMN IF NOT EXISTS "author" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Promise" ADD COLUMN IF NOT EXISTS "rejectReason" TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS "SuggestRule" (
  "id"        TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "source"    TEXT NOT NULL,
  "type"      TEXT NOT NULL,
  "value"     TEXT NOT NULL,
  "label"     TEXT NOT NULL DEFAULT '',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SuggestRule_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SuggestRule_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "SuggestRule_userId_source_type_value_key" ON "SuggestRule"("userId", "source", "type", "value");
