// Мои вопросы и просьбы другим людям (Promise.ask). Предлагаются, только если за сутки не ответили:
// held - найден и придержан, answered - ответили, предлагать не нужно; оба статуса в интерфейсе не видны.
// Дальше обычный путь: suggested, active и так далее. Здесь чистые функции, без сети и базы.
export const ANSWER_WAIT_MS = 24 * 3600_000;
// Проверить ответ не удаётся так долго - показываем вопрос без проверки, чтобы он не потерялся.
export const GIVE_UP_MS = 72 * 3600_000;
export const HIDDEN_STATUSES = ['held', 'answered'];

export const waitedEnough = (asked: Date, now = Date.now()) => now - asked.getTime() >= ANSWER_WAIT_MS;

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

export type TgMsg = { id: number; out: boolean; senderId: string; username: string; text: string; replyTo: number | null; mentionsMe: boolean };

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
