export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import { minskPeriod } from '@/lib/dashboard-title';
import { groupWaiting } from '@/lib/waiting';
import { slackToPlain, snippet } from '@/lib/promote';

// Активные обещания мне и мои вопросы без ответа, сгруппированные по людям.
export async function GET() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = session.user.id;

  const rows = await prisma.promise.findMany({
    where: { userId, status: 'active', deleted: false, OR: [{ ask: true }, ...['SI-', 'TI-', 'JI-'].map((p) => ({ id: { startsWith: p } }))] },
    select: { ask: true, toWhom: true, sourceText: true, id: true, ts: true, author: true, action: true, deadline: true, channel: true, channelId: true, permalink: true, datetime: true },
    take: 500,
  });

  // У старых записей автор не сохранён: для Slack он есть в упоминании, в личном чате Telegram это название чата.
  const noAuthor = rows.filter((r) => !r.author && r.id.startsWith('SI-'));
  const mentions = noAuthor.length
    ? await prisma.mention.findMany({ where: { userId, OR: noAuthor.map((r) => ({ ts: r.ts, channelId: r.channelId })) }, select: { ts: true, channelId: true, author: true } })
    : [];
  const byMessage = new Map(mentions.map((m) => [`${m.channelId}|${m.ts}`, m.author]));

  const today = minskPeriod().today;
  const items = rows.map((r) => ({
    id: r.id, action: r.action, deadline: r.deadline, channel: r.channel, permalink: r.permalink, datetime: r.datetime.toISOString(),
    ...(r.ask ? { question: snippet(slackToPlain(r.sourceText), 200) } : {}),
    // у вопроса ждём того, кого спросили; если имени нет, в toWhom записан канал
    person: r.ask ? (r.toWhom === r.channel ? '' : r.toWhom) : r.author || byMessage.get(`${r.channelId}|${r.ts}`) || (r.id.startsWith('TI-') ? r.channel : ''),
  }));
  return NextResponse.json({ today, groups: groupWaiting(items, today) });
}
