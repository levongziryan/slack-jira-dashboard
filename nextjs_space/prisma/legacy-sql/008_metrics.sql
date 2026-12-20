-- Метрики продукта: расход на модель по дням и дни посещений. Идемпотентно.
-- Тексты сообщений, имена и ключи сюда не пишутся.
CREATE TABLE IF NOT EXISTS "LlmUsage" (
  "userId"       TEXT NOT NULL,
  "day"          TEXT NOT NULL, -- YYYY-MM-DD по UTC, как в консоли Anthropic
  "task"         TEXT NOT NULL, -- promises | status | report | test
  "model"        TEXT NOT NULL,
  "calls"        INTEGER NOT NULL DEFAULT 0,
  "inputTokens"  INTEGER NOT NULL DEFAULT 0,
  "outputTokens" INTEGER NOT NULL DEFAULT 0,
  "costUsd"      DOUBLE PRECISION, -- NULL: цена модели неизвестна
  CONSTRAINT "LlmUsage_pkey" PRIMARY KEY ("userId", "day", "task", "model"),
  CONSTRAINT "LlmUsage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "VisitDay" (
  "userId" TEXT NOT NULL,
  "day"    TEXT NOT NULL, -- YYYY-MM-DD по времени дашборда
  CONSTRAINT "VisitDay_pkey" PRIMARY KEY ("userId", "day"),
  CONSTRAINT "VisitDay_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
