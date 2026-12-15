export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';

// Чаты, из которых бот уже получал сообщения: для выбора в настройках.
export async function GET() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const rows = await prisma.telegramMessage.groupBy({
    by: ['chatId'],
    where: { userId: session.user.id },
    _count: { _all: true },
    _max: { date: true },
  });
  const titles = await prisma.telegramMessage.findMany({
    where: { userId: session.user.id, chatId: { in: rows.map((r) => r.chatId) } },
    orderBy: { date: 'desc' },
    distinct: ['chatId'],
    select: { chatId: true, chatTitle: true },
  });
  const titleOf = new Map(titles.map((t) => [t.chatId, t.chatTitle]));
  const chats = rows
    .map((r) => ({ key: r.chatId, name: titleOf.get(r.chatId) || r.chatId, count: r._count._all, last: r._max.date }))
    .sort((a, b) => Number(b.last ?? 0) - Number(a.last ?? 0));
  return NextResponse.json({ chats });
}
