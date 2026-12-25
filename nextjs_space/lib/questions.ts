// Предложения, которые сначала придерживаются (статус held):
// - мои вопросы и просьбы другим (Promise.ask): предлагаются, если за сутки не ответили;
// - дела на сейчас, «сейчас гляну» (ask = false): если за 4 рабочих часа я больше не писал в том же треде или чате.
// answered - ответили или, похоже, уже сделано, предлагать не нужно. Оба статуса видны только в списке «Скрытое».
// Дальше обычный путь: suggested, active и так далее. Здесь чистые функции, без сети и базы.
import { workedSince, type Schedule } from '@/lib/schedule';

export const ANSWER_WAIT_MS = 24 * 3600_000;
// Проверить ответ не удаётся так долго - показываем вопрос без проверки, чтобы он не потерялся.
export const GIVE_UP_MS = 72 * 3600_000;
export const SOON_WAIT_HOURS = 4; // рабочих часов из расписания пользователя
// Сообщения подряд («сейчас гляну», «минут 10») ещё не значат, что дело сделано.
export const SOON_GAP_MS = 2 * 60_000;
export const HIDDEN_STATUSES = ['held', 'answered'];
export const HIDDEN_DAYS = 14; // за сколько дней показывать «Скрытое»

export function hiddenReason(p: { status: string; ask?: boolean }): string {
  if (p.status === 'answered') return p.ask ? 'Похоже, вам уже ответили' : 'Похоже, вы это уже сделали';
  return p.ask ? 'Предложим, если за сутки не ответят' : `Предложим через ${SOON_WAIT_HOURS} рабочих часа, если вы не вернётесь к этому раньше`;
}

export const firstStatus = (d: { ask: boolean; soon: boolean }) => (d.ask || d.soon ? 'held' : 'suggested');

export const waitedEnough = (asked: Date, now = Date.now()) => now - asked.getTime() >= ANSWER_WAIT_MS;

// Пора ли решать, предлагать ли придержанное.
export const holdOver = (q: { ask: boolean; datetime: Date }, s: Schedule, now = Date.now()) =>
  q.ask ? waitedEnough(q.datetime, now) : workedSince(q.datetime, SOON_WAIT_HOURS, new Date(now), s);
// Выходные входят в ожидание «дел на сейчас», поэтому запас на сбои у них больше.
export const giveUp = (q: { ask: boolean; datetime: Date }, now = Date.now()) =>
  now - q.datetime.getTime() >= (q.ask ? GIVE_UP_MS : 2 * GIVE_UP_MS);

type SlackMsg = { ts?: string; user?: string; text?: string; bot_id?: string; subtype?: string };
const SERVICE = (m: SlackMsg) => !!m.bot_id || (!!m.subtype && !['thread_broadcast', 'file_share', 'me_message'].includes(m.subtype));
const mentioned = (t?: string) => [...String(t ?? '').matchAll(/<@([UW][A-Z0-9]+)/g)].map((m) => m[1]);

const slackLater = (ts: string, me: string, msgs: SlackMsg[]) =>
  msgs.filter((m) => m.user && m.user !== me && !SERVICE(m) && Number(m.ts) > Number(ts));

// В треде ответом считается любое следующее сообщение другого человека.
export const answeredInThread = (ts: string, me: string, replies: SlackMsg[]) => slackLater(ts, me, replies).length > 0;

// Вне треда: в личной переписке любое следующее сообщение собеседника, в канале - от того, кого я упомянул, или с упоминанием меня.
export function answeredInChannel(q: { ts: string; text: string; direct: boolean }, me: string, history: SlackMsg[]): boolean {
  const asked = new Set(mentioned(q.text));
  return slackLater(q.ts, me, history).some((m) => q.direct || asked.has(m.user!) || mentioned(m.text).includes(me));
}

// «Сейчас гляну», и позже я снова написал там же: похоже, сделано.
export const continuedInSlack = (ts: string, me: string, msgs: SlackMsg[]) =>
  msgs.some((m) => m.user === me && !SERVICE(m) && (Number(m.ts) - Number(ts)) * 1000 >= SOON_GAP_MS);

export type TgMsg = { id: number; date: number; out: boolean; senderId: string; username: string; text: string; replyTo: number | null; mentionsMe: boolean };

// Telegram: в личной переписке любое следующее сообщение собеседника. В группе - ответ на мой вопрос, сообщение
// с обращением ко мне или сообщение того, к кому я обращался (через @ или ответом на его сообщение).
export function answeredInTelegram(q: { id: number; text: string; direct: boolean }, msgs: TgMsg[]): boolean {
  const own = msgs.find((m) => m.id === q.id);
  const names = new Set([...(own?.text ?? q.text).matchAll(/@([A-Za-z0-9_]{4,32})/g)].map((m) => m[1].toLowerCase()));
  const target = own?.replyTo ? msgs.find((m) => m.id === own.replyTo && !m.out)?.senderId : '';
  return msgs.some((m) => m.id > q.id && !m.out && (
    q.direct || m.replyTo === q.id || m.mentionsMe
    || (!!m.username && names.has(m.username.toLowerCase())) || (!!target && m.senderId === target)));
}

export function continuedInTelegram(id: number, asked: Date, msgs: TgMsg[]): boolean {
  return msgs.some((m) => m.id > id && m.out && m.date - asked.getTime() >= SOON_GAP_MS);
}
