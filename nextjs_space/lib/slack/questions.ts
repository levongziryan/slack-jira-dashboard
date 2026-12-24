// Шаг после поиска обещаний: мои вопросы старше суток. Есть ответ в Slack - вопрос скрыт, нет - становится предложением.
import { answeredInChannel, answeredInThread, GIVE_UP_MS, waitedEnough } from '@/lib/questions';
import { heldQuestions, settleQuestion, type Held } from '@/lib/held-questions';
import type { SlackRefresh } from '@/lib/slack/context';

const MAX_PER_RUN = 20; // по одному-два запроса к Slack на вопрос; остальные в следующий раз

async function slackGet(token: string, method: string, params: Record<string, string>): Promise<any> {
  const res = await fetch(`https://slack.com/api/${method}?${new URLSearchParams(params)}`, {
    headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
  });
  return res.json();
}

// null: Slack временно не ответил, проверить в следующий раз. Нет прав или сообщение недоступно: считаем, что ответа нет.
async function isAnswered(ctx: SlackRefresh, q: Held): Promise<boolean | null> {
  const { token, slackUserId: me } = ctx;
  const retry = (d: any) => !d || ['ratelimited', 'internal_error', 'fatal_error', 'service_unavailable', 'request_timeout'].includes(d.error);
  try {
    const root = q.threadTs || q.ts;
    const thread = await slackGet(token, 'conversations.replies', { channel: q.channelId, ts: root, oldest: q.ts, inclusive: 'true', limit: '200' });
    if (!thread?.ok) return retry(thread) ? null : false;
    const replies: any[] = thread.messages ?? [];
    if (answeredInThread(q.ts, me, replies)) return true;
    if (root !== q.ts) return false;
    // Вопрос не в треде: ответить могли следующим сообщением.
    const history = await slackGet(token, 'conversations.history', { channel: q.channelId, oldest: q.ts, limit: '200' });
    if (!history?.ok) return retry(history) ? null : false;
    // В сохранённом тексте ID людей уже заменены на имена, поэтому упоминания берутся из самого сообщения.
    const text = String(replies.find((m) => m.ts === q.ts)?.text ?? q.sourceText);
    return answeredInChannel({ ts: q.ts, text, direct: q.channelId.startsWith('D') }, me, history.messages ?? []);
  } catch { return null; }
}

export async function releaseQuestions(ctx: SlackRefresh): Promise<{ suggested: number; answered: number }> {
  const out = { suggested: 0, answered: 0 };
  const due = (await heldQuestions(ctx.uid, 'S-')).filter((q) => waitedEnough(q.datetime)).slice(0, MAX_PER_RUN);
  for (const q of due) {
    const answered = await isAnswered(ctx, q);
    if (answered === null && Date.now() - q.datetime.getTime() < GIVE_UP_MS) continue;
    const r = await settleQuestion(ctx.uid, q, answered === true, ctx.muteRules);
    if (r !== 'muted') out[r]++;
  }
  return out;
}
