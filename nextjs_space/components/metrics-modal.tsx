'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { useModal } from '@/lib/use-escape';
import type { Accuracy, Metrics, WeekMetrics } from '@/lib/metrics';

const SOURCE: Record<string, string> = {
  S: 'Slack, мои', SI: 'Slack, мне', J: 'Jira, мои', JI: 'Jira, мне', T: 'Telegram, мои', TI: 'Telegram, мне',
};
const TASKS: [string, string][] = [['promises', 'Обещания'], ['status', 'Статусы'], ['report', 'Отчёт Jira'], ['test', 'Проверка ключа']];

const ru = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`;
const usd = (n: number) => (n === 0 ? '$0' : n < 0.01 ? '<$0,01' : `$${n.toFixed(2).replace('.', ',')}`);
const share = (part: number, total: number) => (total === 0 ? '—' : `${Math.round((part / total) * 100)}%`);
const num = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
const tokens = (n: number) => (n >= 1000 ? `${num(Math.round(n / 100) / 10)} тыс.` : String(n));
const accepted = (a: Accuracy) => share(a.accepted, a.accepted + a.rejected);

type Line = { label: string; sub?: boolean; value: (w: WeekMetrics) => string };

function WeekTable({ title, note, weeks, lines }: { title: string; note?: string; weeks: WeekMetrics[]; lines: Line[] }) {
  return (
    <section>
      <h3 className="text-sm font-semibold">{title}</h3>
      {note && <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>}
      <div className="mt-2 overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-xs tabular-nums">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium">Неделя</th>
              {weeks.map((w) => (
                <th key={w.from} scope="col" className="whitespace-nowrap px-2 py-2 text-right font-medium" title={`${ru(w.from)}-${ru(w.to)}`}>
                  {w.current ? 'эта' : `с ${ru(w.from)}`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {lines.map((l) => (
              <tr key={l.label}>
                <th scope="row" className={`px-3 py-2 text-left font-normal ${l.sub ? 'pl-6 text-muted-foreground' : ''}`}>{l.label}</th>
                {weeks.map((w) => <td key={w.from} className={`whitespace-nowrap px-2 py-2 text-right ${l.sub ? 'text-muted-foreground' : 'font-medium'}`}>{l.value(w)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function MetricsModal({ onClose }: { onClose: () => void }) {
  useModal(onClose);
  const [data, setData] = useState<Metrics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const r = await fetch('/api/metrics', { cache: 'no-store' });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error ?? `HTTP ${r.status}`);
      setData(d);
    } catch (e: any) {
      setError(e?.message ?? 'Не удалось загрузить метрики');
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const tasks = TASKS.filter(([k]) => data?.weeks.some((w) => w.cost?.byTask[k] !== undefined));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel sm:max-w-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-border bg-card px-4 py-3">
          <h2 className="text-base font-display font-bold">Метрики</h2>
          <div className="flex items-center gap-1">
            <button onClick={() => void load()} className="icon-btn" title="Обновить" aria-label="Обновить">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button onClick={onClose} className="icon-btn" aria-label="Закрыть"><X className="h-4 w-4" /></button>
          </div>
        </div>
        <div className="space-y-5 p-4">
          <p className="text-xs text-muted-foreground">Последние 4 недели с понедельника, видны только вам. Прочерк: данных за неделю нет.</p>
          {error && <p className="text-sm text-destructive">{error}</p>}
          {!error && !data && <p className="text-sm text-muted-foreground">Загрузка...</p>}
          {data && (
            <>
              <WeekTable title="Выполнение моих обещаний" weeks={data.weeks}
                note="Учёт с 17.12.2026. В срок: из обещаний, срок которых выпал на эту неделю и уже прошёл или которые уже закрыты."
                lines={[
                  { label: 'Закрыто в срок', value: (w) => (w.due ? `${w.due.onTime} из ${w.due.total}` : '—') },
                  { label: 'Закрыто всего', value: (w) => (w.completed === null ? '—' : String(w.completed)) },
                  { label: 'Дней до закрытия, медиана', value: (w) => (w.medianDays === null ? '—' : num(w.medianDays)) },
                ]} />
              <p className="-mt-3 text-xs text-muted-foreground">
                Сейчас активных: {data.now.active}, старше 14 дней: {data.now.stale}, без срока: {data.now.noDeadline}.
              </p>

              <WeekTable title="Точность предложений" weeks={data.weeks}
                note="Доля принятых среди разобранных, по неделе появления предложения."
                lines={[
                  { label: 'Принято', value: (w) => accepted(w.accuracy) },
                  { label: 'принято / отклонено', sub: true, value: (w) => `${w.accuracy.accepted} / ${w.accuracy.rejected}` },
                  { label: 'не обещание', sub: true, value: (w) => String(w.accuracy.notPromise) },
                  { label: 'не актуально', sub: true, value: (w) => String(w.accuracy.notRelevant) },
                  { label: 'ждут решения', sub: true, value: (w) => String(w.accuracy.pending) },
                ]} />
              {data.sources.length > 0 && (
                <ul className="-mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  {data.sources.map((s) => (
                    <li key={s.key}>{SOURCE[s.key]}: {accepted(s)} ({s.accepted} из {s.accepted + s.rejected})</li>
                  ))}
                </ul>
              )}

              <WeekTable title="Посещения" weeks={data.weeks}
                note={data.visitsSince ? `Учёт с ${ru(data.visitsSince)}. Вкладка в фоне не считается.` : 'Данных пока нет.'}
                lines={[{ label: 'Дней с открытым дашбордом', value: (w) => (w.visitDays === null ? '—' : `${w.visitDays} из 7`) }]} />

              <WeekTable title="Расход на модель" weeks={data.weeks}
                note={data.usageSince ? `Учёт с ${ru(data.usageSince)}. Оценка по ценам Anthropic, дни по UTC.` : 'Данных пока нет: появятся после первого вызова модели.'}
                lines={[
                  { label: 'Всего', value: (w) => (w.cost ? usd(w.cost.usd) : '—') },
                  ...tasks.map(([k, label]): Line => ({ label, sub: true, value: (w) => (w.cost ? usd(w.cost.byTask[k] ?? 0) : '—') })),
                  { label: 'вызовов', sub: true, value: (w) => (w.cost ? String(w.cost.calls) : '—') },
                  { label: 'токенов на входе', sub: true, value: (w) => (w.cost ? tokens(w.cost.input) : '—') },
                  { label: 'токенов на выходе', sub: true, value: (w) => (w.cost ? tokens(w.cost.output) : '—') },
                ]} />
              {data.unpricedModels.length > 0 && (
                <p className="-mt-3 text-xs text-destructive">Цена неизвестна, в сумму не вошли: {data.unpricedModels.join(', ')}.</p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
