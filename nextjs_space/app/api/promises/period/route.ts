export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import { minskPeriod } from '@/lib/dashboard-title';

// Мои обещания за период для недельного отчёта: выполненные, взятые и ещё открытые, просроченные.
// Входящие (JI-, SI-, TI-), вопросы другим (ask) и перенесённые в «Отложенные» не учитываются.
export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const uid = session.user.id;

  const { searchParams } = new URL(request.url);
  const days = Math.min(30, Math.max(1, parseInt(searchParams.get('days') ?? '7', 10) || 7));
  const since = new Date(Date.now() - days * 24 * 3600_000);
  const today = minskPeriod().today;

  const mine: any = {
    userId: uid,
    deleted: false,
    ask: false,
    AND: [
      { NOT: { id: { startsWith: 'JI-' } } },
      { NOT: { id: { startsWith: 'SI-' } } },
      { NOT: { id: { startsWith: 'TI-' } } },
      { OR: [{ completedSource: null }, { completedSource: { not: 'saved' } }] },
    ],
  };
  const select = { id: true, action: true, toWhom: true, deadline: true, permalink: true, completedAt: true, createdAt: true };

  const [completed, taken, overdue] = await Promise.all([
    prisma.promise.findMany({ where: { ...mine, status: 'completed', completedAt: { gte: since } }, select, orderBy: { completedAt: 'desc' }, take: 200 }),
    prisma.promise.findMany({ where: { ...mine, status: 'active', createdAt: { gte: since } }, select, orderBy: { createdAt: 'desc' }, take: 200 }),
    prisma.promise.findMany({ where: { ...mine, status: 'active', deadline: { not: '', lt: today } }, select, orderBy: { deadline: 'asc' }, take: 200 }),
  ]);

  return NextResponse.json({ days, completed, taken, overdue });
}
