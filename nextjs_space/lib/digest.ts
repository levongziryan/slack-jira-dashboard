// Утренний дайджест: раз в день в выбранное время сообщение в «Избранное» Telegram пользователя.
// Чистые функции без базы и сети: текст и проверка, пора ли отправлять. Отправка: lib/digest-send.ts.
import { isDue, localTime, type Schedule } from '@/lib/schedule';

export type DigestPromise = { id: string; ask?: boolean; action: string; toWhom: string; author: string; channel: string; deadline: string; status: string; createdAt: Date };
export type Digest = { overdue: DigestPromise[]; today: DigestPromise[]; waitingOverdue: DigestPromise[]; suggested: DigestPromise[] };

const INCOMING = /^(SI|JI|TI)-/;
const awaited = (p: DigestPromise) => INCOMING.test(p.id) || !!p.ask; // жду от другого человека
const MAX_LINES = 7; // в разделе; остальное ссылкой на дашборд

// Разделы дайджеста. today - сегодняшняя дата пользователя (ГГГГ-ММ-ДД), since - прошлый дайджест или сутки назад.
export function collectDigest(rows: DigestPromise[], today: string, since: Date): Digest {
  const byDeadline = (a: DigestPromise, b: DigestPromise) => a.deadline.localeCompare(b.deadline) || a.action.localeCompare(b.action, 'ru');
  const active = rows.filter((p) => p.status === 'active');
  const mine = active.filter((p) => !awaited(p));
  return {
    overdue: mine.filter((p) => p.deadline && p.deadline < today).sort(byDeadline),
    today: mine.filter((p) => p.deadline === today).sort(byDeadline),
    waitingOverdue: active.filter((p) => awaited(p) && p.deadline && p.deadline < today).sort(byDeadline),
    suggested: rows.filter((p) => p.status === 'suggested' && p.createdAt >= since)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
  };
}

export const digestEmpty = (d: Digest) => !d.overdue.length && !d.today.length && !d.waitingOverdue.length && !d.suggested.length;

const ru = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
const clean = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');

function section(title: string, items: DigestPromise[], line: (p: DigestPromise) => string): string[] {
  if (!items.length) return [];
  const shown = items.slice(0, MAX_LINES).map((p) => `• ${line(p)}`);
  const rest = items.length - shown.length;
  return [`${title} (${items.length})`, ...shown, ...(rest > 0 ? [`  и ещё ${rest}`] : []), ''];
}

// Текст сообщения. Обычный текст без разметки: в Telegram он читается одинаково везде.
export function digestText(d: Digest, todayRu: string, url: string): string {
  const who = (p: DigestPromise) => (p.toWhom ? `, для ${clean(p.toWhom)}` : '');
  const from = (p: DigestPromise) => clean(p.ask ? (p.toWhom === p.channel ? '' : p.toWhom) : p.author || (p.id.startsWith('TI-') ? p.channel : ''));
  const lines = [
    `Дайджест обещаний на ${todayRu}`,
    '',
    ...section('Просрочено', d.overdue, (p) => `${clean(p.action)}${who(p)} (срок был ${ru(p.deadline)})`),
    ...section('Срок сегодня', d.today, (p) => `${clean(p.action)}${who(p)}`),
    ...section('Жду от других, срок прошёл', d.waitingOverdue, (p) => `${from(p) ? `${from(p)}: ` : ''}${clean(p.action)} (срок был ${ru(p.deadline)})`),
    ...section('Новые предложения', d.suggested, (p) => clean(p.action)),
  ];
  if (digestEmpty(d)) lines.push('Просроченного и срочного нет, новых предложений тоже.', '');
  lines.push(url);
  return lines.join('\n');
}

// Пора ли отправить: в выбранное время в рабочие дни из «Расписания», один раз в день.
// Часы «с» и «до» на дайджест не влияют: у него своё время.
export function digestDue(time: number | null, last: Date | null, now: Date, s: Schedule): boolean {
  if (time === null) return false;
  return isDue('times', last, now, { ...s, from: 0, to: 24 * 60, times: [time] });
}

export function digestTime(v: string | undefined): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(v ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export const userToday = (now: Date, tz: string) => localTime(now, tz).date;
