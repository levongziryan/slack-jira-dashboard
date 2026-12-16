-- Пояснение модели, почему сообщение считается обещанием. Идемпотентно.
ALTER TABLE "Promise" ADD COLUMN IF NOT EXISTS "why" TEXT NOT NULL DEFAULT '';
