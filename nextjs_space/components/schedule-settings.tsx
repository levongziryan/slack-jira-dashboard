'use client';

import { useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { DEFAULT_TZ, WEEK_DAYS, parseSchedule, timeAllowed } from '@/lib/schedule';

const FIELD = 'px-3 py-1.5 text-sm rounded-lg border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring';
const ALL = WEEK_DAYS.map(([d]) => d);

export function ScheduleSettings({ value, onChange, usesTimes }: {
  value: (key: string) => string;
  onChange: (changes: Record<string, string>) => void;
  usesTimes: boolean; // хотя бы один источник обновляется в точное время
}) {
  const browserTz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TZ, []);
  const zones = useMemo(() => {
    const all: string[] = (Intl as any).supportedValuesOf?.('timeZone') ?? [];
    return [...new Set([browserTz, DEFAULT_TZ, value('SCHEDULE_TZ'), ...all].filter(Boolean))].sort();
  }, [browserTz, value]);
  const [newTime, setNewTime] = useState('');

  const tz = value('SCHEDULE_TZ');
  const days = value('SCHEDULE_DAYS') ? value('SCHEDULE_DAYS').split(',') : ALL;
  const times = value('SCHEDULE_TIMES') ? value('SCHEDULE_TIMES').split(',') : [];
  const keys = ['SCHEDULE_TZ', 'SCHEDULE_DAYS', 'SCHEDULE_FROM', 'SCHEDULE_TO', 'SCHEDULE_TIMES'];
  const current = parseSchedule(Object.fromEntries(keys.map((k) => [k, value(k)])));
  // Время вне рабочих часов не сработает, об этом нужно сказать до сохранения.
  const outside = times.filter((t) => !timeAllowed(current, Number(t.slice(0, 2)) * 60 + Number(t.slice(3)), true));

  // Вместе с первой настройкой запоминаем пояс браузера: иначе сервер считал бы время по запасному поясу.
  const change = (c: Record<string, string>) => onChange(tz ? c : { SCHEDULE_TZ: browserTz, ...c });

  const toggleDay = (d: string) => {
    const next = ALL.filter((x) => (x === d ? !days.includes(x) : days.includes(x)));
    if (next.length === 0) return; // без дней автообновление проще выключить у источника
    change({ SCHEDULE_DAYS: next.length === ALL.length ? '' : next.join(',') });
  };
  const addTime = () => {
    if (!newTime) return;
    change({ SCHEDULE_TIMES: [...new Set([...times, newTime])].sort().slice(0, 12).join(',') });
    setNewTime('');
  };

  return (
    <div className="space-y-3">
      <div>
        <span className="text-xs text-muted-foreground">Рабочие дни</span>
        <div className="mt-0.5 flex flex-wrap gap-1">
          {WEEK_DAYS.map(([d, label]) => (
            <button key={d} type="button" onClick={() => toggleDay(d)} aria-pressed={days.includes(d)}
              className={`min-w-10 px-2 py-1.5 text-xs rounded-lg border transition ${days.includes(d) ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background text-muted-foreground hover:bg-muted'}`}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-muted-foreground">Обновлять с
          <input type="time" value={value('SCHEDULE_FROM')} onChange={(e) => change({ SCHEDULE_FROM: e.target.value })} className={`mt-0.5 block ${FIELD}`} />
        </label>
        <label className="text-xs text-muted-foreground">до
          <input type="time" value={value('SCHEDULE_TO')} onChange={(e) => change({ SCHEDULE_TO: e.target.value })} className={`mt-0.5 block ${FIELD}`} />
        </label>
        <span className="pb-2 text-xs text-muted-foreground">Пусто: весь день</span>
      </div>
      <div>
        <span className="text-xs text-muted-foreground">Точное время обновления, для источников с частотой «В точное время»</span>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
          {times.map((t) => (
            <span key={t} className="inline-flex items-center gap-1 rounded-lg border border-input bg-background px-2 py-1 text-sm">
              {t}
              <button type="button" aria-label={`Убрать ${t}`} onClick={() => change({ SCHEDULE_TIMES: times.filter((x) => x !== t).join(',') })}
                className="text-muted-foreground hover:text-foreground"><X className="h-3.5 w-3.5" /></button>
            </span>
          ))}
          <input type="time" aria-label="Новое время" value={newTime} onChange={(e) => setNewTime(e.target.value)} className={FIELD} />
          <button type="button" onClick={addTime} disabled={!newTime}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg border border-input bg-background hover:bg-muted disabled:opacity-50 transition">
            <Plus className="h-3.5 w-3.5" />Добавить
          </button>
        </div>
        {usesTimes && times.length === 0 && <p className="mt-0.5 text-xs text-destructive">Время не задано: источники с частотой «В точное время» обновляться не будут.</p>}
        {outside.length > 0 && <p className="mt-0.5 text-xs text-destructive">Вне рабочих часов, не сработает: {outside.join(', ')}</p>}
      </div>
      <label className="block text-xs text-muted-foreground">Часовой пояс
        <select value={tz || browserTz} onChange={(e) => onChange({ SCHEDULE_TZ: e.target.value })} className={`mt-0.5 block w-full ${FIELD}`}>
          {zones.map((z) => <option key={z} value={z}>{z}{z === browserTz ? ' (как на этом устройстве)' : ''}</option>)}
        </select>
      </label>
    </div>
  );
}
