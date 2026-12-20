// Шаг 4: обещания мне в сообщениях, где меня тегнули (последние 14 дней, но не раньше даты начала загрузки).
import { prisma } from '@/lib/prisma';
import { loadAnalyzedSet, markAnalyzed } from '@/lib/analyzed';
import { detectPromises } from '@/lib/promise-detect';
import { slackToPlain } from '@/lib/promote';
import { hasStopWord } from '@/lib/stopwords';
import { isMuted } from '@/lib/suggest-rules';
import type { SlackRefresh } from '@/lib/slack/context';

export async function collectIncoming(ctx: SlackRefresh): Promise<{ suggested: number; error: string | null }> {
  const { uid, levels, muteRules, stopWords, syncSince } = ctx;
  let incomingSuggested = 0;
  try {
    const twoWeeks = new Date(Date.now() - 14 * 86400000);
    const since = syncSince && syncSince > twoWeeks ? syncSince : twoWeeks;
    const ms = await prisma.mention.findMany({
      where: { userId: uid, deleted: false, datetime: { gte: since } },
      orderBy: { datetime: 'desc' },
      take: 150,
    });
    const incAids = ms.map((m) => `SI-${m.ts}`);
    const seen = await loadAnalyzedSet(uid, incAids);
    const freshIn = ms.filter((m) => !seen.set.has(`SI-${m.ts}`) && m.text.trim().length >= 15 && !hasStopWord(m.text, stopWords) && !isMuted(muteRules, m)).slice(0, 40);
    if (freshIn.length > 0) {
      const det = await detectPromises(
        freshIn.map((m, i) => ({ i, where: `#${m.channel}`, author: m.author, date: m.datetime.toISOString(), text: slackToPlain(m.text).slice(0, 700) })),
        'slack-incoming',
        uid,
        levels,
      );
      if (det.error) return { suggested: 0, error: det.error };
      for (const [iStr, d] of Object.entries(det.out)) {
        const m = freshIn[Number(iStr)];
        if (!m) continue;
        await prisma.promise.upsert({
          where: { userId_id: { userId: uid, id: `SI-${m.ts}` } },
          update: {},
          create: {
            userId: uid,
            id: `SI-${m.ts}`,
            ts: m.ts,
            datetime: m.datetime,
            channel: m.channel,
            channelId: m.channelId,
            toWhom: 'мне',
            author: m.author,
            action: d.action,
            why: d.why,
            condition: d.condition,
            deadline: d.deadline,
            status: 'suggested',
            sourceText: slackToPlain(m.text).slice(0, 600),
            permalink: m.permalink,
            threadTs: m.threadTs,
            priority: m.priority,
            note: `Авто-определение (Slack, входящее), уверенность ${(d.confidence * 100).toFixed(0)}%`,
          },
        });
        incomingSuggested++;
      }
      await markAnalyzed(uid, freshIn.filter((_, i) => det.okIdx.has(i)).map((m) => `SI-${m.ts}`));
    }
    return { suggested: incomingSuggested, error: null };
  } catch (e: any) {
    const error = String(e?.message ?? e).slice(0, 200);
    console.error('[slack-refresh] incoming promises failed:', error);
    return { suggested: incomingSuggested, error };
  }
}
