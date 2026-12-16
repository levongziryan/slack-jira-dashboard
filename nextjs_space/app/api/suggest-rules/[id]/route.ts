export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  const removed = await prisma.suggestRule.deleteMany({ where: { id, userId: session.user.id } });
  if (removed.count === 0) return NextResponse.json({ error: 'Правило не найдено' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
