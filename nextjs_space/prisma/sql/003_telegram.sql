-- Сообщения Telegram, полученные ботом. Идемпотентно.
CREATE TABLE IF NOT EXISTS "TelegramMessage" (
  "userId"       TEXT NOT NULL,
  "chatId"       TEXT NOT NULL,
  "messageId"    INTEGER NOT NULL,
  "chatTitle"    TEXT NOT NULL DEFAULT '',
  "chatType"     TEXT NOT NULL DEFAULT '',
  "chatUsername" TEXT NOT NULL DEFAULT '',
  "fromId"       TEXT NOT NULL DEFAULT '',
  "fromName"     TEXT NOT NULL DEFAULT '',
  "text"         TEXT NOT NULL,
  "date"         TIMESTAMP(3) NOT NULL,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramMessage_pkey" PRIMARY KEY ("userId", "chatId", "messageId"),
  CONSTRAINT "TelegramMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "TelegramMessage_userId_date_idx" ON "TelegramMessage"("userId", "date");
