import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/error-log';

// Фоновые задачи на сервере. Долгое обновление (Slack, Jira, Telegram) запускается и продолжается,
// даже если браузер оборвал запрос: на телефоне это происходит при переключении на другое приложение.
// Браузер получает id задачи и опрашивает /api/jobs/<id>; после возврата в приложение опрос продолжается.
// Состояние хранится в таблице Job: после перезапуска приложения задача, которая шла в этот момент,
// получает понятную ошибку (markInterruptedJobs), а не пропадает.

export type JobState = {
  id: string;
  userId: string;
  kind: string;
  status: 'running' | 'done' | 'error';
  startedAt: Date;
  finishedAt: Date | null;
  httpStatus: number | null;
  result: unknown;
  error: string | null;
  progress: unknown;
};

// Возможности задачи изнутри: сообщить прогресс и узнать, не остановил ли её пользователь.
export type JobContext = {
  setProgress: (p: unknown) => Promise<void>;
  cancelled: () => Promise<boolean>;
};

export const STOPPED = 'Остановлено пользователем';

// Для синхронного запуска без фоновой задачи.
const NO_JOB: JobContext = { setProgress: async () => {}, cancelled: async () => false };

const KEEP_DAYS = 7;
const STUCK_MS = 30 * 60 * 1000;
export const INTERRUPTED = 'Обновление прервано перезапуском сервера. Запустите его ещё раз.';

function toState(j: any): JobState {
  const parse = (v: string | null | undefined) => {
    if (!v) return null;
    try { return JSON.parse(v); } catch { return null; }
  };
  return { ...j, status: j.status as JobState['status'], result: parse(j.result), progress: parse(j.progress) };
}

// Вызывается при старте приложения: всё, что числилось выполняющимся, прервано перезапуском.
export async function markInterruptedJobs(): Promise<number> {
  const r = await prisma.job.updateMany({
    where: { status: 'running' },
    data: { status: 'error', error: INTERRUPTED, finishedAt: new Date() },
  });
  await prisma.job.deleteMany({ where: { startedAt: { lt: new Date(Date.now() - KEEP_DAYS * 86400000) } } });
  return r.count;
}

export async function getJob(id: string, userId: string): Promise<JobState | null> {
  const j = await prisma.job.findFirst({ where: { id, userId } });
  if (!j) return null;
  // зависшая задача (больше 30 минут) считается упавшей
  if (j.status === 'running' && Date.now() - j.startedAt.getTime() > STUCK_MS) {
    const upd = await prisma.job.update({
      where: { id },
      data: { status: 'error', error: 'Задача не завершилась за 30 минут', finishedAt: new Date() },
    });
    return toState(upd);
  }
  return toState(j);
}

// Задача того же вида уже идёт: возвращается она, вторая не запускается.
export async function startJob(userId: string, kind: string, run: (ctx: JobContext) => Promise<Response>): Promise<JobState> {
  const running = await prisma.job.findFirst({
    where: { userId, kind, status: 'running', startedAt: { gt: new Date(Date.now() - STUCK_MS) } },
    orderBy: { startedAt: 'desc' },
  });
  if (running) return toState(running);

  const job = await prisma.job.create({ data: { id: randomUUID(), userId, kind, status: 'running' } });
  const ctx: JobContext = {
    setProgress: async (p) => {
      try {
        await prisma.job.updateMany({ where: { id: job.id, status: 'running' }, data: { progress: JSON.stringify(p).slice(0, 10_000) } });
      } catch { /* прогресс не обязателен */ }
    },
    cancelled: async () => {
      const j = await prisma.job.findUnique({ where: { id: job.id }, select: { status: true } }).catch(() => null);
      return !!j && j.status !== 'running';
    },
  };
  void (async () => {
    let status: JobState['status'] = 'error';
    let httpStatus: number | null = null;
    let result: unknown = null;
    let error: string | null = null;
    try {
      const res = await run(ctx);
      httpStatus = res.status;
      result = await res.json().catch(() => null);
      status = res.ok ? 'done' : 'error';
      if (!res.ok) error = String((result as any)?.error ?? `HTTP ${res.status}`).slice(0, 500);
    } catch (e: any) {
      error = String(e?.message ?? e).slice(0, 500);
      await logError(userId, `фоновая задача: ${kind}`, e);
    }
    try {
      // Остановленную пользователем задачу не перезаписываем: её статус уже выставлен.
      await prisma.job.updateMany({
        where: { id: job.id, status: 'running' },
        data: { status, httpStatus, error, result: result == null ? null : JSON.stringify(result).slice(0, 200_000), finishedAt: new Date() },
      });
    } catch (e: any) {
      console.error('[jobs] не удалось сохранить результат задачи', job.id, e?.message ?? e);
    }
  })();
  return toState(job);
}

// Заголовок X-Run-As-Job: 1 - запустить фоном и сразу вернуть id; без него - обычный синхронный ответ.
export function wantsJob(req: Request): boolean {
  return req.headers.get('x-run-as-job') === '1';
}

// Остановка по просьбе пользователя. Задача сама проверяет cancelled() и завершает работу.
export async function cancelJob(id: string, userId: string): Promise<boolean> {
  const r = await prisma.job.updateMany({
    where: { id, userId, status: 'running' },
    data: { status: 'error', error: STOPPED, finishedAt: new Date() },
  });
  return r.count > 0;
}

export async function runMaybeAsJob(req: Request, userId: string, kind: string, run: (ctx: JobContext) => Promise<Response>): Promise<Response> {
  if (!wantsJob(req)) return run(NO_JOB);
  const job = await startJob(userId, kind, run);
  return NextResponse.json({ jobId: job.id, status: job.status }, { status: 202 });
}
