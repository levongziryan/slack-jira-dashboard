// Расписание автообновления: рабочие дни, часы и точное время в часовом поясе пользователя.
// Чистые функции без базы. Общее для всех каналов; без настроек обновление идёт круглосуточно, как раньше.
export const DEFAULT_TZ = 'Europe/Minsk'; // запасной пояс: по нему дашборд считает дни (lib/dashboard-title.ts)
export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
export const WEEK_DAYS: [string, string][] = [['1', 'Пн'], ['2', 'Вт'], ['3', 'Ср'], ['4', 'Чт'], ['5', 'Пт'], ['6', 'Сб'], ['7', 'Вс']];

export type Schedule = {
  tz: string;
  days: number[];   // 1 - понедельник, 7 - воскресенье
  from: number;     // минуты от полуночи; from > to: часы через полночь
  to: number;
  times: number[];  // точное время обновления, по возрастанию
};
export type RefreshMode = number | 'times' | null; // минуты, "по времени" или выключено

const toMinutes = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
const list = (v?: string) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);

export function isTimeZone(tz: string): boolean {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}

export function parseSchedule(s: Record<string, string | undefined>): Schedule {
  const time = (v: string | undefined, fallback: number) => (v && TIME_PATTERN.test(v) ? toMinutes(v) : fallback);
  const days = [...new Set(list(s.SCHEDULE_DAYS).map(Number).filter((d) => d >= 1 && d <= 7))];
  return {
    tz: s.SCHEDULE_TZ && isTimeZone(s.SCHEDULE_TZ) ? s.SCHEDULE_TZ : DEFAULT_TZ,
    days: days.length ? days : [1, 2, 3, 4, 5, 6, 7],
    from: time(s.SCHEDULE_FROM, 0),
    to: time(s.SCHEDULE_TO, 24 * 60),
    times: [...new Set(list(s.SCHEDULE_TIMES).filter((x) => TIME_PATTERN.test(x)).map(toMinutes))].sort((a, b) => a - b),
  };
}

export function parseMode(v: string | undefined): RefreshMode {
  if (v === 'times') return 'times';
  return Number(v) > 0 ? Number(v) : null;
}

// Дата, день недели и минуты от полуночи в заданном поясе.
export function localTime(at: Date, tz: string): { date: string; day: number; minutes: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(at).map((x) => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, day: new Date(`${date}T00:00:00Z`).getUTCDay() || 7, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

// Конец рабочих часов включён только для точного времени: при часах до 18:00 обновление в 18:00 сработает.
export function timeAllowed(s: Schedule, minutes: number, includeEnd = false): boolean {
  const beforeEnd = includeEnd ? minutes <= s.to : minutes < s.to;
  return s.from <= s.to ? minutes >= s.from && beforeEnd : minutes >= s.from || beforeEnd;
}

// Прошло ли с момента from столько рабочих часов. Шаг 15 минут; расписание почти без часов не держит дольше недели.
export function workedSince(from: Date, hours: number, now: Date, s: Schedule): boolean {
  const STEP = 15 * 60_000;
  let left = hours * 3600_000;
  if (now.getTime() - from.getTime() >= 7 * 24 * 3600_000) return true;
  for (let at = from.getTime(); at + STEP <= now.getTime() && left > 0; at += STEP) {
    const t = localTime(new Date(at), s.tz);
    if (s.days.includes(t.day) && timeAllowed(s, t.minutes)) left -= STEP;
  }
  return left <= 0;
}

// Пора ли обновить канал. last - прошлое автообновление, null: ещё не было.
// Частота: рабочее время и прошёл интервал, поэтому в начале рабочего дня обновление идёт сразу.
// Точное время: последнее прошедшее сегодня время, после которого обновления не было. Если сервер
// был выключен, пропущенное сегодня время отработает один раз, вчерашнее не навёрстывается.
export function isDue(mode: RefreshMode, last: Date | null, now: Date, s: Schedule): boolean {
  if (mode === null) return false;
  const t = localTime(now, s.tz);
  if (!s.days.includes(t.day)) return false;
  if (mode === 'times') {
    const slot = s.times.filter((x) => x <= t.minutes && timeAllowed(s, x, true)).at(-1);
    if (slot === undefined) return false;
    if (!last) return true;
    const l = localTime(last, s.tz);
    return l.date < t.date || (l.date === t.date && l.minutes < slot);
  }
  if (!timeAllowed(s, t.minutes)) return false;
  // небольшой запас, чтобы 30-минутный интервал не сдвигался на лишний тик
  return !last || now.getTime() - last.getTime() >= mode * 60_000 - 60_000;
}
