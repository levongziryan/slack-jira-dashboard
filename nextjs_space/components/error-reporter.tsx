'use client';

import { useEffect } from 'react';

// Отправляет в журнал ошибок то, что сервер сам не видит:
// - запрос к /api/ не дошёл или оборвался (нет сети, приложение ушло в фон на телефоне);
// - nginx ответил страницей ошибки 502/503/504 (приложение недоступно или не успело ответить);
// - ошибки JavaScript в браузере.
// Если отправить не удалось, запись ждёт в localStorage и уходит при следующей возможности.

type Item = { source: string; message: string; details?: unknown; at: string };
const QUEUE_KEY = 'errorLogQueue';
const MAX_QUEUE = 30;

let origFetch: typeof fetch | null = null;
let installed = false;

function readQueue(): Item[] {
  try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); } catch { return []; }
}
function writeQueue(q: Item[]) {
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-MAX_QUEUE))); } catch { /* хранилище недоступно */ }
}

async function send(item: Item): Promise<boolean> {
  const f = origFetch ?? fetch;
  try {
    const res = await f('/api/errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: item.source, message: item.message, details: { ...((item.details as any) ?? {}), at: item.at } }),
      keepalive: true,
    });
    // 4xx (например, сессия закончилась) - повторять бессмысленно, запись выбрасываем.
    return res.ok || (res.status >= 400 && res.status < 500);
  } catch {
    return false;
  }
}

let flushing = false;
async function flush() {
  if (flushing) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  flushing = true;
  try {
    let q = readQueue();
    while (q.length > 0) {
      if (!(await send(q[0]))) break;
      q = q.slice(1);
      writeQueue(q);
    }
  } finally {
    flushing = false;
  }
}

export function reportClientError(source: string, message: string, details?: unknown) {
  const item: Item = { source, message: String(message).slice(0, 1000), details, at: new Date().toISOString() };
  writeQueue([...readQueue(), item]);
  void flush();
}

function apiPath(input: RequestInfo | URL): string | null {
  try {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const u = new URL(url, window.location.origin);
    if (u.origin !== window.location.origin || !u.pathname.startsWith('/api/')) return null;
    if (u.pathname.startsWith('/api/errors') || u.pathname.startsWith('/api/auth')) return null;
    return u.pathname;
  } catch {
    return null;
  }
}

function install() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  origFetch = window.fetch.bind(window);
  const of = origFetch;

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = apiPath(input);
    if (!path) return of(input, init);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const started = Date.now();
    const hidden = () => (document.visibilityState === 'hidden' ? 'да' : 'нет');
    try {
      const res = await of(input, init);
      const ct = res.headers.get('content-type') ?? '';
      if (res.status >= 502 && res.status <= 504 && !ct.includes('application/json')) {
        reportClientError(path, `Сервер не ответил: HTTP ${res.status}`, { method, ms: Date.now() - started, hidden: hidden() });
      }
      return res;
    } catch (e: any) {
      if (e?.name !== 'AbortError' || !init?.signal?.aborted) {
        reportClientError(path, `Запрос оборвался: ${e?.name ?? 'Error'}: ${e?.message ?? e}`, {
          method, ms: Date.now() - started, hidden: hidden(), online: navigator.onLine ? 'да' : 'нет',
        });
      }
      throw e;
    }
  };

  window.addEventListener('error', (ev) => {
    const msg = ev.error?.message ?? ev.message;
    if (!msg || ev.error?.name === 'ChunkLoadError') return;
    reportClientError('js', msg, { file: ev.filename, line: ev.lineno, stack: String(ev.error?.stack ?? '').slice(0, 2000) });
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const r: any = ev.reason;
    const msg = r?.message ?? String(r);
    // Оборванные запросы уже записаны обёрткой fetch.
    if (!msg || r?.name === 'AbortError' || /fetch|network|load failed/i.test(msg)) return;
    reportClientError('js (promise)', msg, { stack: String(r?.stack ?? '').slice(0, 2000) });
  });
  window.addEventListener('online', () => void flush());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void flush(); });
  void flush();
}

export function ErrorReporter() {
  useEffect(() => { install(); }, []);
  return null;
}
