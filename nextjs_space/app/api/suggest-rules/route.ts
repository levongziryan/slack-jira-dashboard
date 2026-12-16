export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import { displayChannel } from '@/lib/channel-label';
import { promiseSource } from '@/lib/promise-source';
import { isMuted, normRuleValue } from '@/lib/suggest-rules';

export async function GET() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const rules = await prisma.suggestRule.findMany({ where: { userId: session.user.id }, orderBy: { createdAt: 'desc' } });
  return NextResponse.json(rules);
}

// Тело: { promiseId, type: "channel" | "author" }. Правило строится по предложению на сервере.
// Это предложение и остальные ждущие предложения, подходящие под правило, отклоняются.
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = session.user.id;

  const body = await request.json().catch(() => null);
  const type = body?.type;
  if (type !== 'channel' && type !== 'author') return NextResponse.json({ error: 'Неверный тип правила' }, { status: 400 });
  const p = await prisma.promise.findUnique({ where: { userId_id: { userId, id: String(body?.promiseId ?? '') } } });
  if (!p || p.status !== 'suggested') return NextResponse.json({ error: 'Предложение не найдено' }, { status: 404 });

  const source = promiseSource(p);
  const value = normRuleValue(type === 'channel' ? p.channelId : p.author);
  if (source === 'manual' || !value) return NextResponse.json({ error: 'Для этого предложения правило создать нельзя' }, { status: 400 });
  const label = type === 'author' ? p.author : source === 'jira' ? `Проект ${p.channelId}` : source === 'telegram' ? p.channel : displayChannel(p.channel);

  const rule = await prisma.suggestRule.upsert({
    where: { userId_source_type_value: { userId, source, type, value } },
    update: {},
    create: { userId, source, type, value, label },
  });

  const pending = await prisma.promise.findMany({
    where: { userId, status: 'suggested', deleted: false },
    select: { id: true, permalink: true, channelId: true, author: true },
  });
  const ids = pending.filter((x) => promiseSource(x) === source && isMuted([rule], x)).map((x) => x.id);
  const { count } = await prisma.promise.updateMany({
    where: { userId, status: 'suggested', id: { in: ids } },
    data: { status: 'rejected', rejectReason: 'rule' },
  });
  return NextResponse.json({ rule, rejected: count }, { status: 201 });
}
