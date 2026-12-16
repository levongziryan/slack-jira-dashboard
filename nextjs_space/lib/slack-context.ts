// Контекст для анализа своих сообщений Slack: имена вместо ID и предыдущие сообщения треда.
import { resolveSlackNames } from '@/lib/slack-users';
import { slackToPlain } from '@/lib/promote';

const MAX_THREADS = 15;
const BEFORE = 4; // сколько предыдущих сообщений треда показать модели

type Msg = { ts: string; channelId: string; text: string; threadTs?: string | null };
const idsIn = (t: string) => [...t.matchAll(/<@([UW][A-Z0-9]+)/g)].map((m) => m[1]);

// Ошибка чтения треда не мешает анализу: сообщение уйдёт без контекста.
export async function withSlackContext(token: string, msgs: Msg[]): Promise<{ text: string; context: string }[]> {
  const threads = new Map<string, any[]>();
  for (const m of msgs) {
    const key = `${m.channelId}:${m.threadTs}`;
    if (!m.threadTs || m.threadTs === m.ts || !m.channelId || threads.has(key) || threads.size >= MAX_THREADS) continue;
    threads.set(key, []);
    try {
      const res = await fetch(
        `https://slack.com/api/conversations.replies?channel=${encodeURIComponent(m.channelId)}&ts=${encodeURIComponent(m.threadTs)}&limit=200`,
        { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
      );
      const d: any = await res.json();
      if (d?.ok) threads.set(key, d.messages ?? []);
    } catch { /* без контекста */ }
  }
  const before = msgs.map((m) => (threads.get(`${m.channelId}:${m.threadTs}`) ?? [])
    .filter((x) => x?.ts && x?.text && Number(x.ts) < Number(m.ts))
    .slice(-BEFORE));
  const ids = [...msgs.flatMap((m) => idsIn(m.text)), ...before.flat().flatMap((x) => [...idsIn(String(x.text)), ...(x.user ? [String(x.user)] : [])])];
  const names = await resolveSlackNames(token, ids);
  const plain = (t: string) => slackToPlain(t.replace(/<@([UW][A-Z0-9]+)(?:\|[^>]+)?>/g, (_m, id: string) => `@${names.get(id) ?? id}`));
  return msgs.map((m, i) => ({
    text: plain(m.text),
    context: before[i].map((x) => `${names.get(String(x.user ?? '')) ?? 'участник'}: ${plain(String(x.text)).slice(0, 300)}`).join('\n'),
  }));
}
