import { prisma } from '@/lib/prisma';

// Снимки данных Jira (списки задач и последний отчёт) хранятся в базе: вкладки открываются без обращения к Jira.

export async function readCache<T>(userId: string, kind: string): Promise<{ data: T; updatedAt: Date } | null> {
  const row = await prisma.jiraCache.findUnique({ where: { userId_kind: { userId, kind } } });
  return row ? { data: row.payload as unknown as T, updatedAt: row.updatedAt } : null;
}

// Меняет одну запись внутри payload.items одним запросом: параллельные записи других ключей не теряются.
export async function setCacheItem(userId: string, kind: string, key: string, item: unknown): Promise<void> {
  const json = JSON.stringify(item);
  await prisma.$executeRaw`
    INSERT INTO "JiraCache" ("userId", "kind", "payload", "updatedAt")
    VALUES (${userId}, ${kind}, jsonb_build_object('items', jsonb_build_object(${key}::text, ${json}::jsonb)), CURRENT_TIMESTAMP)
    ON CONFLICT ("userId", "kind") DO UPDATE SET
      "payload" = jsonb_set(
        CASE WHEN jsonb_typeof("JiraCache"."payload"->'items') = 'object' THEN "JiraCache"."payload" ELSE '{"items":{}}'::jsonb END,
        ARRAY['items', ${key}::text], ${json}::jsonb, true),
      "updatedAt" = CURRENT_TIMESTAMP`;
}

// Дописывает поля в запись payload.items[key], если она не изменилась с момента generatedAt. false: запись уже другая.
export async function patchCacheItem(userId: string, kind: string, key: string, generatedAt: string, patch: object): Promise<boolean> {
  const json = JSON.stringify(patch);
  const n = await prisma.$executeRaw`
    UPDATE "JiraCache" SET
      "payload" = jsonb_set("payload", ARRAY['items', ${key}::text], ("payload"->'items'->${key}::text) || ${json}::jsonb),
      "updatedAt" = CURRENT_TIMESTAMP
    WHERE "userId" = ${userId} AND "kind" = ${kind}
      AND "payload"->'items'->${key}::text->>'generatedAt' = ${generatedAt}`;
  return n > 0;
}

export async function writeCache(userId: string, kind: string, data: unknown): Promise<Date> {
  const payload = data as any;
  const row = await prisma.jiraCache.upsert({
    where: { userId_kind: { userId, kind } },
    update: { payload },
    create: { userId, kind, payload },
  });
  return row.updatedAt;
}
