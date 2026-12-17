export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { cancelJob, getJob } from '@/lib/jobs';

// Состояние фоновой задачи: running / done / error и, когда задача завершена, её ответ.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  const job = await getJob(id, session.user.id);
  if (!job) return NextResponse.json({ error: 'Задача не найдена (возможно, сервер перезапускался)' }, { status: 404 });
  return NextResponse.json({
    id: job.id,
    kind: job.kind,
    status: job.status,
    startedAt: job.startedAt.toISOString(),
    finishedAt: job.finishedAt ? job.finishedAt.toISOString() : null,
    httpStatus: job.httpStatus ?? null,
    result: job.status === 'running' ? null : job.result ?? null,
    error: job.error ?? null,
    progress: job.progress ?? null,
  });
}

// Остановить задачу. Уже выполненная часть работы сохраняется.
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  const stopped = await cancelJob(id, session.user.id);
  return NextResponse.json({ stopped });
}
