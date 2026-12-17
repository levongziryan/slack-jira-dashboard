'use client';

// Запуск долгого обновления фоном на сервере и ожидание результата.
// Если телефон свернул приложение и запрос оборвался, сервер продолжает работу,
// а после возврата в приложение опрос продолжается с того же места.
// id задачи хранится в localStorage: после перезагрузки страницы результат можно дождаться через resumeJob.

export type JobResult = { ok: boolean; status: number; data: any };
export type JobOptions = { onProgress?: (p: any) => void };

const POLL_MS = 2000;
const MAX_WAIT_MS = 30 * 60 * 1000;
const storeKey = (key: string) => `job:${key}`;

function remember(key: string, id: string) {
  try { localStorage.setItem(storeKey(key), JSON.stringify({ id, at: Date.now() })); } catch { /* хранилище недоступно */ }
}
function forget(key: string) {
  try { localStorage.removeItem(storeKey(key)); } catch { /* хранилище недоступно */ }
}
export function pendingJob(key: string): string | null {
  try {
    const v = JSON.parse(localStorage.getItem(storeKey(key)) || 'null');
    if (!v?.id || Date.now() - Number(v.at) > MAX_WAIT_MS) return null;
    return String(v.id);
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Пока страница скрыта, не опрашиваем: ждём возврата в приложение.
function whenVisible(): Promise<void> {
  if (typeof document === 'undefined' || document.visibilityState === 'visible') return Promise.resolve();
  return new Promise((resolve) => {
    const h = () => {
      if (document.visibilityState === 'visible') {
        document.removeEventListener('visibilitychange', h);
        resolve();
      }
    };
    document.addEventListener('visibilitychange', h);
  });
}

async function poll(key: string, id: string, opts: JobOptions = {}): Promise<JobResult> {
  const started = Date.now();
  while (Date.now() - started < MAX_WAIT_MS) {
    await sleep(POLL_MS);
    await whenVisible();
    let res: Response;
    try {
      res = await fetch(`/api/jobs/${encodeURIComponent(id)}`, { cache: 'no-store' });
    } catch {
      continue; // сеть ещё не вернулась после сворачивания
    }
    const d: any = await res.json().catch(() => null);
    if (res.status === 404 || res.status === 401) {
      forget(key);
      return { ok: false, status: res.status, data: { error: d?.error ?? 'Результат обновления неизвестен' } };
    }
    if (d?.progress != null) opts.onProgress?.(d.progress);
    if (!res.ok || d?.status === 'running') continue;
    forget(key);
    const data = d?.result ?? { error: d?.error ?? 'Ошибка обновления' };
    return { ok: d?.status === 'done', status: Number(d?.httpStatus ?? 0), data };
  }
  forget(key);
  return { ok: false, status: 0, data: { error: 'Обновление не завершилось за 30 минут' } };
}

// key - вид обновления (например 'jira-promises'); одна задача одного вида за раз.
export async function runJob(key: string, url: string, init: RequestInit = {}, opts: JobOptions = {}): Promise<JobResult> {
  const headers = new Headers(init.headers);
  headers.set('X-Run-As-Job', '1');
  const res = await fetch(url, { ...init, headers });
  const d: any = await res.json().catch(() => null);
  if (res.status !== 202 || !d?.jobId) return { ok: res.ok, status: res.status, data: d };
  remember(key, d.jobId);
  return poll(key, d.jobId, opts);
}

// Дождаться задачи, запущенной до перезагрузки страницы. null: незавершённой задачи нет.
export async function resumeJob(key: string, opts: JobOptions = {}): Promise<JobResult | null> {
  const id = pendingJob(key);
  if (!id) return null;
  return poll(key, id, opts);
}

// Остановить задачу этого вида, запущенную из браузера. Опрос завершится с ошибкой «Остановлено».
export async function stopJob(key: string): Promise<void> {
  const id = pendingJob(key);
  if (!id) return;
  await fetch(`/api/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
}
