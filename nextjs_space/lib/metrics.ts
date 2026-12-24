import { minskPeriod } from '@/lib/dashboard-title';
import { isIncoming } from '@/lib/promise-source';
import { HIDDEN_STATUSES } from '@/lib/questions';

// Метрики продукта за последние 4 календарные недели (с понедельника). Чистый расчёт без обращений к базе.

export const METRIC_WEEKS = 4;
// Раньше этого дня дата закрытия (completedAt) приблизительная, см. триггер в миграции 0_init.
export const EXACT_COMPLETION_SINCE = '2026-12-17';
const STALE_DAYS = 14;

export interface PromiseRow {
  id: string; ask?: boolean; status: string; rejectReason: string; deleted: boolean; deadline: string;
  datetime: Date; createdAt: Date; completedAt: Date | null; completedSource: string | null;
}
export interface UsageRow { day: string; task: string; model: string; calls: number; inputTokens: number; outputTokens: number; costUsd: number | null }

export interface Accuracy { accepted: number; rejected: number; notPromise: number; notRelevant: number; pending: number }
export interface WeekMetrics {
  from: string; to: string; current: boolean;
  accuracy: Accuracy;
  completed: number | null;                       // null: данных за неделю нет
  medianDays: number | null;
  due: { onTime: number; total: number } | null;  // обещания со сроком на этой неделе
  visitDays: number | null;
  cost: { usd: number; calls: number; input: number; output: number; byTask: Record<string, number> } | null;
}
export interface Metrics {
  weeks: WeekMetrics[];
  sources: ({ key: string } & Accuracy)[];
  now: { active: number; stale: number; noDeadline: number };
  visitsSince: string | null;
  usageSince: string | null;
  unpricedModels: string[];
}

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const localDay = (d: Date) => minskPeriod(d).today;

export function metricWeeks(now: Date): { from: string; to: string }[] {
  const today = localDay(now);
  const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 - понедельник
  const monday = addDays(today, -dow);
  return Array.from({ length: METRIC_WEEKS }, (_, i) => {
    const from = addDays(monday, -7 * (METRIC_WEEKS - 1 - i));
    return { from, to: addDays(from, 6) };
  });
}

// Предложения модели: префикс id задаёт источник и направление. Добавленное вручную (P-, PB-, PM-) сюда не входит.
const suggestionKey = (id: string) => /^(SI|S|JI|J|TI|T)-/.exec(id)?.[1] ?? null;

const emptyAccuracy = (): Accuracy => ({ accepted: 0, rejected: 0, notPromise: 0, notRelevant: 0, pending: 0 });

function addToAccuracy(a: Accuracy, p: PromiseRow) {
  if (HIDDEN_STATUSES.includes(p.status)) return; // придержано или уже решено (lib/questions.ts): пользователю не предлагалось
  if (p.status === 'suggested') { if (!p.deleted) a.pending++; return; }
  if (p.status === 'rejected') {
    if (p.rejectReason === 'rule') return; // отклонило правило, а не человек
    a.rejected++;
    if (p.rejectReason === 'not_promise') a.notPromise++;
    if (p.rejectReason === 'not_relevant') a.notRelevant++;
    return;
  }
  a.accepted++; // принято, в том числе «Уже сделано» и удалённое позже
}

function median(v: number[]): number | null {
  if (v.length === 0) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function computeMetrics(input: {
  now: Date; promises: PromiseRow[]; visits: string[]; visitsSince: string | null; usage: UsageRow[]; usageSince: string | null;
}): Metrics {
  const { now, promises, visits, visitsSince, usage, usageSince } = input;
  const today = localDay(now);
  const ranges = metricWeeks(now);
  const start = ranges[0].from;
  const mine = promises.filter((p) => !p.deleted && !isIncoming(p.id) && !p.ask && p.completedSource !== 'saved');
  const suggestions = promises.filter((p) => suggestionKey(p.id) && localDay(p.createdAt) >= start);

  const weeks = ranges.map(({ from, to }): WeekMetrics => {
    const inWeek = (day: string) => day >= from && day <= to;

    const accuracy = emptyAccuracy();
    suggestions.filter((p) => inWeek(localDay(p.createdAt))).forEach((p) => addToAccuracy(accuracy, p));

    const exact = to >= EXACT_COMPLETION_SINCE;
    const closed = mine.filter((p) => {
      if (p.status !== 'completed' || !p.completedAt) return false;
      const d = localDay(p.completedAt);
      return inWeek(d) && d >= EXACT_COMPLETION_SINCE;
    });
    // Считаются все обещания со сроком на этой неделе, а не только закрытые: иначе просроченные выпали бы из доли.
    // Открытое обещание со сроком сегодня или позже ещё не просрочено и в расчёт не входит.
    const due = { onTime: 0, total: 0 };
    for (const p of mine) {
      if (!p.deadline || !inWeek(p.deadline) || p.deadline < EXACT_COMPLETION_SINCE) continue;
      if (p.status === 'completed' && p.completedAt) {
        due.total++;
        if (localDay(p.completedAt) <= p.deadline) due.onTime++;
      } else if (p.status === 'active' && p.deadline < today) due.total++;
    }

    const rows = usage.filter((u) => inWeek(u.day));
    const byTask: Record<string, number> = {};
    for (const u of rows) byTask[u.task] = (byTask[u.task] ?? 0) + (u.costUsd ?? 0);
    const sum = (f: (u: UsageRow) => number) => rows.reduce((s, u) => s + f(u), 0);

    return {
      from, to, current: inWeek(today), accuracy,
      completed: exact ? closed.length : null,
      medianDays: median(closed.map((p) => Math.max(0, (p.completedAt!.getTime() - p.datetime.getTime()) / 86400_000))),
      due: exact ? due : null,
      visitDays: visitsSince && to >= visitsSince ? new Set(visits.filter(inWeek)).size : null,
      cost: usageSince && to >= usageSince
        ? { usd: sum((u) => u.costUsd ?? 0), calls: sum((u) => u.calls), input: sum((u) => u.inputTokens), output: sum((u) => u.outputTokens), byTask }
        : null,
    };
  });

  const sources = ['S', 'SI', 'J', 'JI', 'T', 'TI'].map((key) => {
    const a = emptyAccuracy();
    suggestions.filter((p) => suggestionKey(p.id) === key).forEach((p) => addToAccuracy(a, p));
    return { key, ...a };
  }).filter((s) => s.accepted + s.rejected + s.pending > 0);

  const active = mine.filter((p) => p.status === 'active');
  return {
    weeks, sources,
    now: {
      active: active.length,
      stale: active.filter((p) => now.getTime() - p.datetime.getTime() > STALE_DAYS * 86400_000).length,
      noDeadline: active.filter((p) => !p.deadline).length,
    },
    visitsSince, usageSince,
    unpricedModels: [...new Set(usage.filter((u) => u.costUsd === null).map((u) => u.model))],
  };
}
