export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { getJob } from '@/lib/jobs';

// Состояние фоновой задачи: running / done / error и, когда задача завершена, её ответ.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  const job = getJob(id, session.user.id);
  if (!job) return NextResponse.json({ error: 'Задача не найдена (возможно, сервер перезапускался)' }, { status: 404 });
  return NextResponse.json({
    id: job.id,
    kind: job.kind,
    status: job.status,
    startedAt: new Date(job.startedAt).toISOString(),
    finishedAt: job.finishedAt ? new Date(job.finishedAt).toISOString() : null,
    httpStatus: job.httpStatus ?? null,
    result: job.status === 'running' ? null : job.result ?? null,
    error: job.error ?? null,
  });
}
