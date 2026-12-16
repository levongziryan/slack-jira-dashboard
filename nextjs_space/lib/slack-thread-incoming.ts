// Входящие обещания из тредов Slack, где я участвовал, но меня не тегнули.
// Треды берутся из моих сообщений (поиск from:me): если моё сообщение в треде, тред читается целиком
// (conversations.replies), и сообщения других людей за последние 14 дней отправляются на анализ.
// Сообщения с тегом меня пропускаются: их уже разбирает анализ упоминаний.
import { prisma } from '@/lib/prisma';
import { loadAnalyzedSet, markAnalyzed } from '@/lib/analyzed';
import { detectPromises } from '@/lib/promise-detect';
import { hasStopWord } from '@/lib/stopwords';
import { slackToPlain } from '@/lib/promote';
import { resolveSlackNames, SLACK_ID_RE } from '@/lib/slack-users';
import { buildPermalink, getWorkspaceUrl } from '@/lib/slack-links';
import { threadTsFromPermalink } from '@/lib/slack-sync';
import { getOwnerNames } from '@/lib/config';
import type { SuggestLevels } from '@/lib/suggest-levels';
import { isMuted, type SuggestRuleLite } from '@/lib/suggest-rules';

const MAX_THREADS = 15;
const MAX_MESSAGES = 40;
const WINDOW_DAYS = 14;

type Thread = { channelId: string; channel: string; threadTs: string };

export async function collectThreadIncoming(opts: {
  uid: string;
  token: string;
  slackUserId: string;
  ownMatches: any[];
  allowed: Set<string>;
  stopWords: string[];
  since?: Date | null;
  levels: SuggestLevels;
  muteRules: SuggestRuleLite[];
}): Promise<{ suggested: number; analyzed: number; threads: number; error?: string }> {
  const { uid, token, slackUserId, ownMatches, allowed, stopWords } = opts;
  const windowStart = Date.now() - WINDOW_DAYS * 86400000;
  const fromMs = opts.since && opts.since.getTime() > windowStart ? opts.since.getTime() : windowStart;

  // Треды, в которых я писал (свежие сначала).
  const threads = new Map<string, Thread>();
  const sorted = [...ownMatches].sort((a, b) => Number(b?.ts ?? 0) - Number(a?.ts ?? 0));
  for (const m of sorted) {
    const channelId = String(m?.channel?.id ?? '');
    const threadTs = m?.thread_ts ?? threadTsFromPermalink(m?.permalink ?? '');
    if (!channelId || !threadTs) continue;
    if (allowed.size > 0 && !allowed.has(channelId.toUpperCase())) continue;
    if (Number(m?.ts ?? 0) * 1000 < fromMs) continue;
    if (isMuted(opts.muteRules, { channelId })) continue;
    const key = `${channelId}:${threadTs}`;
    if (!threads.has(key)) threads.set(key, { channelId, channel: String(m?.channel?.name ?? channelId), threadTs });
    if (threads.size >= MAX_THREADS) break;
  }
  if (threads.size === 0) return { suggested: 0, analyzed: 0, threads: 0 };

  // Сообщения других людей из этих тредов.
  type Msg = { ts: string; user: string; text: string; channelId: string; channel: string; threadTs: string };
  const msgs: Msg[] = [];
  let scopeError = '';
  const meTag = `<@${slackUserId}`;
  for (const t of threads.values()) {
    const res = await fetch(
      `https://slack.com/api/conversations.replies?channel=${encodeURIComponent(t.channelId)}&ts=${encodeURIComponent(t.threadTs)}&limit=200`,
      { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
    );
    const d: any = await res.json().catch(() => null);
    if (!d?.ok) {
      if (d?.error === 'missing_scope') scopeError = 'нет прав на чтение тредов (channels:history, groups:history, im:history, mpim:history)';
      continue;
    }
    for (const m of d.messages ?? []) {
      const ts = String(m?.ts ?? '');
      const text = String(m?.text ?? '');
      if (!ts || !m?.user || m.user === slackUserId || m?.bot_id || m?.subtype) continue;
      if (Number(ts) * 1000 < fromMs) continue;
      if (text.includes(meTag)) continue; // упоминание: разбирается в анализе упоминаний
      if (text.trim().length < 15 || hasStopWord(text, stopWords)) continue;
      msgs.push({ ts, user: m.user, text, channelId: t.channelId, channel: t.channel, threadTs: t.threadTs });
    }
  }
  if (msgs.length === 0) return { suggested: 0, analyzed: 0, threads: threads.size, error: scopeError || undefined };

  // Та же метка SI-<ts>, что у анализа упоминаний: одно сообщение не анализируется дважды.
  const seen = await loadAnalyzedSet(uid, msgs.map((m) => `SI-${m.ts}`));
  const unseen = msgs.filter((m) => !seen.set.has(`SI-${m.ts}`));
  // Имена нужны до отбора: правила "не предлагать от человека" сравнивают имя.
  const names = unseen.length
    ? await resolveSlackNames(token, [...new Set(unseen.map((m) => m.user).filter((u) => SLACK_ID_RE.test(u)))])
    : new Map<string, string>();
  const fresh = unseen
    .filter((m) => !isMuted(opts.muteRules, { author: names.get(m.user) ?? m.user }))
    .sort((a, b) => Number(b.ts) - Number(a.ts))
    .slice(0, MAX_MESSAGES);
  if (fresh.length === 0) return { suggested: 0, analyzed: 0, threads: threads.size, error: scopeError || undefined };

  const me = (await getOwnerNames(uid)).primary || 'владелец';
  const det = await detectPromises(
    fresh.map((m, i) => ({
      i,
      where: `#${m.channel} (тред, где участвует ${me})`,
      author: names.get(m.user) ?? m.user,
      date: new Date(Number(m.ts) * 1000).toISOString(),
      text: slackToPlain(m.text).slice(0, 700),
    })),
    'slack-thread',
    uid,
    opts.levels,
  );
  if (det.error) return { suggested: 0, analyzed: fresh.length, threads: threads.size, error: det.error };

  const wsUrl = await getWorkspaceUrl(token);
  let suggested = 0;
  for (const [iStr, d] of Object.entries(det.out)) {
    const m = fresh[Number(iStr)];
    if (!m) continue;
    const id = `SI-${m.ts}`;
    await prisma.promise.upsert({
      where: { userId_id: { userId: uid, id } },
      update: {},
      create: {
        userId: uid,
        id,
        ts: m.ts,
        datetime: new Date(Number(m.ts) * 1000),
        channel: m.channel,
        channelId: m.channelId,
        toWhom: 'мне',
        author: names.get(m.user) ?? m.user,
        action: d.action,
        why: d.why,
        condition: d.condition,
        deadline: d.deadline,
        status: 'suggested',
        sourceText: slackToPlain(m.text).slice(0, 600),
        permalink: buildPermalink(wsUrl, m.channelId, m.ts, m.threadTs),
        threadTs: m.threadTs,
        priority: false,
        note: `Авто-определение (Slack, тред без тега, входящее), уверенность ${(d.confidence * 100).toFixed(0)}%`,
      },
    });
    suggested++;
  }
  await markAnalyzed(uid, fresh.filter((_, i) => det.okIdx.has(i)).map((m) => `SI-${m.ts}`));
  return { suggested, analyzed: fresh.length, threads: threads.size, error: scopeError || undefined };
}
