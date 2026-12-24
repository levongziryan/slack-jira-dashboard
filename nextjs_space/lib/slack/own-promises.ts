// Шаг 2: мои обещания в моих сообщениях.
import { prisma } from '@/lib/prisma';
import { loadAnalyzedSet, markAnalyzed } from '@/lib/analyzed';
import { displayChannel } from '@/lib/channel-label';
import { getOwnerNames } from '@/lib/config';
import { matchesRules } from '@/lib/priority';
import { firstStatus } from '@/lib/questions';
import { detectPromises } from '@/lib/promise-detect';
import { withSlackContext } from '@/lib/slack-context';
import { threadTsFromPermalink } from '@/lib/slack-sync';
import { hasStopWord } from '@/lib/stopwords';
import { isMuted } from '@/lib/suggest-rules';
import { slackSearchIn } from '@/lib/slack/search';
import type { SlackRefresh } from '@/lib/slack/context';

export type OwnResult = {
  ownMatches: any[];            // мои сообщения: по ним же ищутся треды с входящими обещаниями
  searchError: string | null;
  suggested: number;
  fresh: number;
  analyzed: number;
  analyzedMarked: number;
  llm: { error?: string; kept: number } | null;
  storeError: string | null;    // не прочитана или не записана память разобранных сообщений
};

export async function collectOwnPromises(ctx: SlackRefresh): Promise<OwnResult> {
  const { uid, token, levels, muteRules, rules, stopWords } = ctx;
  const ownData = await slackSearchIn(token, `from:<@${ctx.slackUserId}>${ctx.afterQuery}`, ctx.allowed);
  const ownMatches: any[] = (ownData?.ok ? ownData?.messages?.matches ?? [] : []).filter((m: any) => !hasStopWord(m?.text, stopWords));

  // Skip messages already turned into a suggestion/promise (stable id S-<ts>)
  const candidateIds = ownMatches.map((m) => `S-${m?.ts}`).filter((x) => x !== 'S-undefined');
  const existing = await prisma.promise.findMany({
    where: { userId: uid, id: { in: candidateIds } },
    select: { id: true },
  });
  const existingSet = new Set(existing.map((e) => e.id));

  const notSuggested = ownMatches.filter((m) => m?.ts && m?.text && !existingSet.has(`S-${m.ts}`));
  // Сообщения, уже отправленные на анализ (даже без найденных обязательств), повторно не анализируем.
  const analyzedStore = await loadAnalyzedSet(uid, notSuggested.map((m) => String(m.ts)));
  const fresh = notSuggested.filter((m) => !analyzedStore.set.has(String(m.ts)) && !isMuted(muteRules, { channelId: m?.channel?.id }));
  // cap LLM input
  const minMine = levels.mine;
  // Предложения из моих сообщений выключены: ничего не отправляем на анализ и не помечаем проанализированным.
  const toAnalyze = (minMine === null ? [] : fresh).slice(0, 40).map((m, idx) => ({
    idx,
    ts: m.ts,
    channelId: m?.channel?.id ?? '',
    channel: m?.channel?.name ?? m?.channel?.id ?? '',
    text: String(m.text).slice(0, 700),
    permalink: m?.permalink ?? '',
    threadTs: m?.thread_ts ?? threadTsFromPermalink(m?.permalink ?? ''),
  }));

  let suggested = 0;
  let llmDiag: { error?: string; kept: number } | null = null;
  let analyzedMarked = 0;
  let analyzedStoreError: string | null = analyzedStore.error ?? null;
  if (minMine !== null && toAnalyze.length > 0) {
    const prepared = await withSlackContext(token, toAnalyze);
    const me = (await getOwnerNames(uid)).primary;
    const detected = await detectPromises(
      toAnalyze.map((m, i) => ({
        i, where: displayChannel(m.channel), author: me, date: new Date(parseFloat(m.ts) * 1000).toISOString(), ...prepared[i],
      })),
      'slack-mine',
      uid,
      levels,
    );
    llmDiag = { error: detected.error, kept: Object.keys(detected.out).length };
    for (const [iStr, det] of Object.entries(detected.out)) {
      const m = toAnalyze[Number(iStr)];
      if (!m) continue;
      const id = `S-${m.ts}`;
      await prisma.promise.upsert({
        where: { userId_id: { userId: uid, id } },
        update: {},
        create: {
          userId: uid,
          id,
          ts: m.ts,
          datetime: new Date(parseFloat(m.ts) * 1000),
          channel: m.channel,
          channelId: m.channelId,
          toWhom: det.who || m.channel,
          action: det.action,
          why: det.why,
          condition: det.condition,
          deadline: det.deadline,
          ask: det.ask,
          status: firstStatus(det), // вопросы и «дела на сейчас» сначала придерживаются
          sourceText: m.text,
          permalink: m.permalink,
          threadTs: m.threadTs,
          priority: matchesRules({ channel: m.channel, channelId: m.channelId, author: '', ts: m.ts, permalink: m.permalink }, rules),
          note: det.confidence ? `Авто-определение, уверенность ${(det.confidence * 100).toFixed(0)}%` : 'Авто-определение',
        },
      });
      if (firstStatus(det) === 'suggested') suggested++;
    }
    // Помечаем как проанализированные только тексты с успешным ответом модели, остальные повторим.
    if (detected.okIdx.size > 0) {
      const marked = await markAnalyzed(uid, toAnalyze.filter((_, i) => detected.okIdx.has(i)).map((m) => String(m.ts)));
      analyzedMarked = marked.saved;
      if (marked.error) analyzedStoreError = marked.error;
    }
  }
  return {
    ownMatches,
    searchError: ownData?.ok ? null : String(ownData?.error ?? 'no response'),
    suggested,
    fresh: fresh.length,
    analyzed: toAnalyze.length,
    analyzedMarked,
    llm: llmDiag,
    storeError: analyzedStoreError,
  };
}
