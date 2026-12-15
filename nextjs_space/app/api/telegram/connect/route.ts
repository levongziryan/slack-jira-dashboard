export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { connectWebhook, getTelegramConfig } from '@/lib/telegram';
import { logError } from '@/lib/error-log';

// Подключение бота: проверка токена и установка webhook на этот сайт.
export async function POST() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const uid = session.user.id;
  const cfg = await getTelegramConfig(uid);
  if (!cfg) return NextResponse.json({ ok: false, error: 'Сначала сохраните токен бота' }, { status: 400 });
  const r = await connectWebhook(uid, cfg.token);
  if (!r.ok) {
    await logError(uid, 'telegram: подключение бота', r.error ?? 'ошибка');
    return NextResponse.json({ ok: false, error: r.error }, { status: 502 });
  }
  return NextResponse.json({ ok: true, bot: r.bot });
}
