export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/error-log';

// Журнал ошибок текущего пользователя: последние 200 записей.
// ?summary=1 - только число ошибок за последние 24 часа (для отметки на кнопке).
export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (new URL(request.url).searchParams.get('summary')) {
    const recent = await prisma.errorLog.count({
      where: { userId: session.user.id, createdAt: { gte: new Date(Date.now() - 86400000) } },
    });
    return NextResponse.json({ recent });
  }
  const items = await prisma.errorLog.findMany({
    where: { userId: session.user.id },
    orderBy: { createdAt: 'desc' },
    take: 200,
    select: { id: true, source: true, message: true, details: true, createdAt: true },
  });
  return NextResponse.json({ items });
}

// Ошибка из браузера: сбой сети при запросе к API или ошибка JavaScript.
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json().catch(() => null);
  const source = String(body?.source ?? '').trim().slice(0, 80);
  const message = String(body?.message ?? '').trim().slice(0, 1000);
  if (!source || !message) return NextResponse.json({ error: 'Некорректный запрос' }, { status: 400 });

  // Защита от потока одинаковых ошибок: не больше 30 записей из браузера за 10 минут.
  const recent = await prisma.errorLog.count({
    where: { userId: session.user.id, source: { startsWith: 'браузер' }, createdAt: { gte: new Date(Date.now() - 10 * 60000) } },
  });
  if (recent >= 30) return NextResponse.json({ ok: true, skipped: true });

  await logError(session.user.id, `браузер: ${source}`, message, body?.details);
  return NextResponse.json({ ok: true });
}

export async function DELETE() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const r = await prisma.errorLog.deleteMany({ where: { userId: session.user.id } });
  return NextResponse.json({ ok: true, deleted: r.count });
}
