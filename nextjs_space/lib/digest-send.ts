// Сбор и отправка утреннего дайджеста в «Избранное» Telegram пользователя (через его вход, не бота).
import { prisma } from '@/lib/prisma';
import { getUserSettings } from '@/lib/settings';
import { parseSchedule } from '@/lib/schedule';
import { appBaseUrl } from '@/lib/config';
import { withTelegram } from '@/lib/telegram-client';
import { collectDigest, digestEmpty, digestText, userToday } from '@/lib/digest';

const DAY = 24 * 3600_000;

// since: прошлый дайджест; без него новые предложения за сутки.
// force: отправить и пустой дайджест (кнопка «Отправить сейчас»); по расписанию пустой не отправляется.
export async function sendDigest(userId: string, opts: { since?: Date | null; force?: boolean; now?: Date } = {}): Promise<{ sent: boolean; text: string }> {
  const now = opts.now ?? new Date();
  const s = await getUserSettings(userId);
  const tz = parseSchedule(s).tz;
  const today = userToday(now, tz);
  const since = opts.since && now.getTime() - opts.since.getTime() < 7 * DAY ? opts.since : new Date(now.getTime() - DAY);
  const rows = await prisma.promise.findMany({
    where: { userId, deleted: false, status: { in: ['active', 'suggested'] } },
    select: { id: true, ask: true, action: true, toWhom: true, author: true, channel: true, deadline: true, status: true, createdAt: true },
    take: 2000,
  });
  const digest = collectDigest(rows, today, since);
  const text = digestText(digest, `${today.slice(8, 10)}.${today.slice(5, 7)}.${today.slice(0, 4)}`, appBaseUrl());
  if (digestEmpty(digest) && !opts.force) return { sent: false, text };
  await withTelegram(userId, (client) => client.sendMessage('me', { message: text, linkPreview: false }));
  return { sent: true, text };
}
