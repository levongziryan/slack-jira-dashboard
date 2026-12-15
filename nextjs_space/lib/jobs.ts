import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { logError } from '@/lib/error-log';

// Фоновые задачи на сервере. Долгое обновление (Slack, Jira) запускается и продолжается,
// даже если браузер оборвал запрос: на телефоне это происходит при переключении на другое приложение.
// Браузер получает id задачи и опрашивает /api/jobs/<id>; после возврата в приложение опрос продолжается.
// Хранилище в памяти процесса: приложение работает в одном контейнере. После перезапуска задачи теряются,
// браузер в этом случае получает 404 и показывает, что результат неизвестен.

export type JobState = {
  id: string;
  userId: string;
  kind: string;
  status: 'running' | 'done' | 'error';
  startedAt: number;
  finishedAt?: number;
  httpStatus?: number;
  result?: unknown;
  error?: string;
};

const KEEP_MS = 60 * 60 * 1000;
const g = globalThis as unknown as { __dashJobs?: Map<string, JobState> };
const jobs: Map<string, JobState> = g.__dashJobs ?? (g.__dashJobs = new Map());

function cleanup() {
  const now = Date.now();
  for (const [id, j] of jobs) {
    if (j.finishedAt && now - j.finishedAt > KEEP_MS) jobs.delete(id);
    // зависшая задача (больше 30 минут) считается упавшей
    else if (!j.finishedAt && now - j.startedAt > 30 * 60 * 1000) {
      j.status = 'error';
      j.error = 'Задача не завершилась за 30 минут';
      j.finishedAt = now;
    }
  }
}

export function getJob(id: string, userId: string): JobState | null {
  cleanup();
  const j = jobs.get(id);
  return j && j.userId === userId ? j : null;
}

// Задача того же вида уже идёт: возвращается она, вторая не запускается.
export function startJob(userId: string, kind: string, run: () => Promise<Response>): JobState {
  cleanup();
  for (const j of jobs.values()) {
    if (j.userId === userId && j.kind === kind && j.status === 'running') return j;
  }
  const job: JobState = { id: randomUUID(), userId, kind, status: 'running', startedAt: Date.now() };
  jobs.set(job.id, job);
  void (async () => {
    try {
      const res = await run();
      job.httpStatus = res.status;
      job.result = await res.json().catch(() => null);
      job.status = res.ok ? 'done' : 'error';
      if (!res.ok) job.error = String((job.result as any)?.error ?? `HTTP ${res.status}`);
    } catch (e: any) {
      job.status = 'error';
      job.error = String(e?.message ?? e).slice(0, 500);
      await logError(userId, `фоновая задача: ${kind}`, e);
    } finally {
      job.finishedAt = Date.now();
    }
  })();
  return job;
}

// Заголовок X-Run-As-Job: 1 - запустить фоном и сразу вернуть id; без него - обычный синхронный ответ.
export function wantsJob(req: Request): boolean {
  return req.headers.get('x-run-as-job') === '1';
}

export async function runMaybeAsJob(req: Request, userId: string, kind: string, run: () => Promise<Response>): Promise<Response> {
  if (!wantsJob(req)) return run();
  const job = startJob(userId, kind, run);
  return NextResponse.json({ jobId: job.id, status: job.status }, { status: 202 });
}
