export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/error-log';
import { minskPeriod } from '@/lib/dashboard-title';
import { computeMetrics, metricWeeks } from '@/lib/metrics';

// Метрики текущего пользователя за 4 недели. Тексты обещаний не читаются и не отдаются.
export async function GET() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = session.user.id;
  try {
    const now = new Date();
    const from = metricWeeks(now)[0].from;
    const since = new Date(Date.parse(`${from}T00:00:00Z`) - 86400_000); // с запасом на часовой пояс
    const [promises, visits, firstVisit, usage, firstUsage] = await Promise.all([
      prisma.promise.findMany({
        where: { userId, OR: [{ status: 'active' }, { createdAt: { gte: since } }, { completedAt: { gte: since } }, { deadline: { gte: from } }] },
        select: { id: true, ask: true, status: true, rejectReason: true, deleted: true, deadline: true, datetime: true, createdAt: true, completedAt: true, completedSource: true },
      }),
      prisma.visitDay.findMany({ where: { userId, day: { gte: from } }, select: { day: true } }),
      prisma.visitDay.aggregate({ where: { userId }, _min: { day: true } }),
      prisma.llmUsage.findMany({ where: { userId, day: { gte: from } } }),
      prisma.llmUsage.aggregate({ where: { userId }, _min: { day: true } }),
    ]);
    return NextResponse.json(computeMetrics({
      now, promises, visits: visits.map((v) => v.day), visitsSince: firstVisit._min.day, usage, usageSince: firstUsage._min.day,
    }));
  } catch (e: any) {
    await logError(userId, 'метрики', e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

// Отметка «сегодня пользователь смотрел дашборд»: одна на день. Фоновые обновления её не ставят.
export async function POST() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    await prisma.visitDay.createMany({ data: [{ userId: session.user.id, day: minskPeriod().today }], skipDuplicates: true });
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    await logError(session.user.id, 'метрики: посещение', e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
