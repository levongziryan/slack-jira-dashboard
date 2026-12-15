export const dynamic = 'force-dynamic';
export const maxDuration = 60;

import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { readCache, writeCache } from '@/lib/jira-cache';
import { withTelegram } from '@/lib/telegram-client';
import { logError } from '@/lib/error-log';

type Chat = { key: string; name: string; kind: string };
const KIND = 'telegram-chats';

// Сохранённый список чатов (для выбора в настройках). В Telegram не обращается.
export async function GET() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const saved = await readCache<{ chats: Chat[] }>(session.user.id, KIND);
  return NextResponse.json({ cached: Boolean(saved), chats: saved?.data?.chats ?? [], fetchedAt: saved?.updatedAt.toISOString() ?? null });
}

// Загрузка списка чатов из Telegram: последние 300 диалогов.
export async function POST() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const uid = session.user.id;
  try {
    const chats = await withTelegram(uid, async (client) => {
      const dialogs = await client.getDialogs({ limit: 300 });
      return dialogs
        .filter((d) => d.id != null)
        .map((d) => ({
          key: String(d.id),
          name: String(d.title || d.name || d.id),
          kind: d.isChannel ? (d.isGroup ? 'группа' : 'канал') : d.isGroup ? 'группа' : 'личный',
        }));
    });
    const at = await writeCache(uid, KIND, { chats });
    return NextResponse.json({ cached: true, chats, fetchedAt: at.toISOString() });
  } catch (e: any) {
    await logError(uid, 'telegram: список чатов', e);
    return NextResponse.json({ error: String(e?.message ?? e).slice(0, 200) }, { status: 502 });
  }
}
