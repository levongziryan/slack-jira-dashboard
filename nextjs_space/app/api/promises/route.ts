export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import { minskPeriod } from '@/lib/dashboard-title';
import { readPaging } from '@/lib/paging';
import { HIDDEN_DAYS, HIDDEN_STATUSES } from '@/lib/questions';

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status') ?? 'active';
  const channel = searchParams.get('channel');
  const to = searchParams.get('to');
  const search = searchParams.get('q');
  const priorityOnly = searchParams.get('priority') === 'true';
  const overdueOnly = searchParams.get('overdue') === 'true';
  const source = searchParams.get('source') ?? '';

  // completedSource 'saved' = сообщение перенесено в "Отложенные" (пин), в обещаниях не показываем
  const where: any = { userId: session.user.id, status, deleted: false, AND: [{ OR: [{ completedSource: null }, { completedSource: { not: 'saved' } }] }] };
  // Принятый вопрос другому человеку не моё дело: он показывается в «Жду»
  if (status === 'active') where.ask = false;
  // «Скрытое»: придержано или, по мнению правил, уже решено (lib/questions.ts)
  if (status === 'hidden') {
    where.status = { in: HIDDEN_STATUSES };
    where.datetime = { gte: new Date(Date.now() - HIDDEN_DAYS * 86400_000) };
  }
  // Источник кодируется префиксом id: J-/JI- Jira, T-/TI- Telegram, S-/SI-/PB-/PM- Slack, P- вручную
  // (старые P- со ссылкой на slack.com - из Slack); входящие: JI-, SI-, TI-.
  if (source === 'jira') where.AND.push({ id: { startsWith: 'J' } });
  else if (source === 'telegram') where.AND.push({ id: { startsWith: 'T' } });
  else if (source === 'manual') where.AND.push({ id: { startsWith: 'P-' } }, { NOT: { permalink: { contains: 'slack.com' } } });
  else if (source === 'slack') where.AND.push(
    { NOT: { id: { startsWith: 'J' } } },
    { NOT: { id: { startsWith: 'T' } } },
    { OR: [{ NOT: { id: { startsWith: 'P-' } } }, { permalink: { contains: 'slack.com' } }] },
  );
  else if (source === 'incoming') where.AND.push({ OR: [{ id: { startsWith: 'JI-' } }, { id: { startsWith: 'SI-' } }, { id: { startsWith: 'TI-' } }] });
  if (channel) where.channel = channel;
  if (to) where.toWhom = { contains: to, mode: 'insensitive' };
  if (priorityOnly) where.priority = true;
  if (overdueOnly) where.deadline = { not: '', lt: minskPeriod().today };
  if (search) {
    where.OR = [
      { action: { contains: search, mode: 'insensitive' } },
      { toWhom: { contains: search, mode: 'insensitive' } },
      { channel: { contains: search, mode: 'insensitive' } },
    ];
  }

  if (searchParams.get('count') === '1') {
    return NextResponse.json({ total: await prisma.promise.count({ where }) });
  }

  const paging = readPaging(searchParams);
  const orderBy: any = [{ priority: 'desc' }, { datetime: 'desc' }, { id: 'asc' }];
  if (paging) {
    const [items, total] = await Promise.all([
      prisma.promise.findMany({ where, orderBy, skip: paging.offset, take: paging.limit }),
      prisma.promise.count({ where }),
    ]);
    return NextResponse.json({ items, total });
  }

  const promises = await prisma.promise.findMany({ where, orderBy, take: 200 });
  return NextResponse.json(promises);
}

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json();
  // Суффикс случайный и достаточно длинный: прежние две цифры давали коллизии id в один день.
  const id = `P-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 8)}`;

  const promise = await prisma.promise.create({
    data: {
      userId: session.user.id,
      id,
      ts: String(Date.now() / 1000),
      datetime: new Date(),
      channel: body.channel ?? '',
      channelId: body.channelId ?? '',
      toWhom: body.toWhom ?? '',
      action: body.action ?? '',
      condition: body.condition ?? '',
      deadline: body.deadline ?? '',
      status: 'active',
      sourceText: body.sourceText ?? '',
      permalink: body.permalink ?? '',
      priority: body.priority ?? false,
      note: body.note ?? '',
    },
  });

  return NextResponse.json(promise, { status: 201 });
}
