export const dynamic = 'force-dynamic';
// Обновление Slack. Здесь только порядок шагов и итог, сами шаги в lib/slack/.
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/error-log';
import { requestUserId } from '@/lib/internal-auth';
import { runMaybeAsJob } from '@/lib/jobs';
import { getOwnerConnectorToken } from '@/lib/owner-connector';
import { backfillPermalinks } from '@/lib/slack-links';
import { resolveUserId } from '@/lib/slack-sync';
import { backfillAuthorNames, backfillChannelNames, backfillLoginNames, backfillTextMentions, normalizePeople } from '@/lib/slack-users';
import { loadSlackRefresh } from '@/lib/slack/context';
import { collectIncoming } from '@/lib/slack/incoming';
import { collectMentions } from '@/lib/slack/mentions';
import { collectOwnPromises } from '@/lib/slack/own-promises';
import { releaseQuestions } from '@/lib/slack/questions';
import { syncReactions, type PinsResult } from '@/lib/slack/pins';
import { collectThreadIncoming } from '@/lib/slack/thread-incoming';

export async function POST(req: Request) {
  // сессия браузера или внутренний вызов автообновления
  const appUid = await requestUserId(req);
  if (!appUid) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return runMaybeAsJob(req, appUid, 'slack-refresh', () => refreshSlack(appUid));
}

async function refreshSlack(uid: string): Promise<Response> {
  // uid - пользователь дашборда; userId ниже - ID пользователя в Slack
  let token: string;
  try {
    token = await getOwnerConnectorToken({ service: 'SLACK' }, uid);
  } catch (e: any) {
    await logError(uid, 'slack: обновление', e?.message ?? 'Slack не подключён');
    return NextResponse.json({ error: e?.message ?? 'Slack не подключён', available: false }, { status: 400 });
  }

  const { userId, error: userIdError } = await resolveUserId(token);
  if (userIdError) console.error('[slack-refresh]', userIdError);
  if (!userId) {
    await logError(uid, 'slack: обновление', `Не удалось определить пользователя Slack (${userIdError ?? 'неизвестная ошибка'})`);
    return NextResponse.json({ error: `Не удалось определить пользователя Slack (${userIdError ?? 'неизвестная ошибка'})` }, { status: 502 });
  }

  try {
    const ctx = await loadSlackRefresh(uid, token, userId);

    // 1) Упоминания владельца. Без них продолжать нечего.
    const mentions = await collectMentions(ctx);
    if (mentions.error) {
      await logError(uid, 'slack: поиск упоминаний', mentions.error);
      return NextResponse.json({ error: mentions.error }, { status: 502 });
    }

    // 2) Мои обещания в моих сообщениях
    const own = await collectOwnPromises(ctx);
    // Вопросы и «дела на сейчас» после паузы: без ответа становятся предложениями
    let questions = { suggested: 0, answered: 0 };
    let questionsError: string | null = null;
    try { questions = await releaseQuestions(ctx); }
    catch (e: any) { questionsError = String(e?.message ?? e).slice(0, 300); }

    // 3) Реакции: пины, ✅ и ⏳
    const pins: PinsResult = { savedCount: 0, newSaved: 0, reconciled: { mentions: 0, promises: 0, saved: 0 } };
    let reactionsError: string | null = null;
    try {
      await syncReactions(ctx, pins);
    } catch (e: any) {
      reactionsError = String(e?.message ?? e).slice(0, 300);
      console.error('[slack-refresh] reactions failed:', reactionsError);
    }

    await fixNames(uid, token);

    // 4) Обещания мне: сообщения, где меня тегнули, затем треды, где я писал, но меня не тегнули
    let incomingSuggested = 0;
    let incomingError: string | null = null;
    let threadIncoming = { suggested: 0, analyzed: 0, threads: 0 } as { suggested: number; analyzed: number; threads: number; error?: string };
    if (ctx.levels.incoming !== null) {
      const incoming = await collectIncoming(ctx);
      incomingSuggested = incoming.suggested;
      incomingError = incoming.error;
      try {
        threadIncoming = await collectThreadIncoming(ctx, own.ownMatches);
        incomingSuggested += threadIncoming.suggested;
      } catch (e: any) {
        threadIncoming.error = String(e?.message ?? e).slice(0, 200);
      }
    }

    const suggestedTotal = await prisma.promise.count({ where: { userId: uid, status: 'suggested' } });

    const ownError = own.searchError;
    const warning =
      userIdError ? userIdError
      : ownError ? `поиск своих сообщений в Slack: ${ownError}`
      : own.llm?.error ? `анализ обязательств (LLM): ${own.llm.error}`
      : reactionsError ? `реакции Slack: ${reactionsError}`
      : own.storeError ? `память анализа: ${own.storeError}`
      : null;
    const diag = {
      build: 'selfhost-3',
      userId,
      ownSearch: { ok: !ownError, error: ownError, found: own.ownMatches.length },
      fresh: own.fresh,
      analyzed: own.analyzed,
      analyzedMarked: own.analyzedMarked,
      llm: own.llm,
      questions,
      threadIncoming,
    };
    const { upserted, newMentions } = mentions;
    const { savedCount, newSaved, reconciled } = pins;
    const suggested = own.suggested + questions.suggested;
    // Каждая частичная ошибка обновления - отдельной записью в журнал.
    const partial: [string, string | null | undefined][] = [
      ['slack: поиск своих сообщений', ownError],
      ['slack: анализ обязательств (LLM)', own.llm?.error],
      ['slack: реакции', reactionsError],
      ['slack: проверка ответов на вопросы', questionsError],
      ['slack: память анализа', own.storeError],
      ['slack: входящие обещания', incomingError],
      ['slack: входящие обещания из тредов без тега', threadIncoming.error],
    ];
    for (const [src, err] of partial) if (err) await logError(uid, src, err);
    console.log('[slack-refresh]', JSON.stringify({ upserted, newMentions, suggested, suggestedTotal, savedCount, newSaved, ...diag, warning }));

    return NextResponse.json({ ok: true, upserted, newMentions, suggested, incomingSuggested, incomingError, suggestedTotal, savedCount, newSaved, reconciled, available: true, warning, diag });
  } catch (e: any) {
    await logError(uid, 'slack: обновление', e);
    return NextResponse.json({ error: e?.message ?? 'Ошибка обновления' }, { status: 500 });
  }
}

// Slack ID и логины в сохранённых записях заменяются на имена, пустые ссылки дописываются. Сбой обновлению не мешает.
async function fixNames(uid: string, token: string) {
  try {
    const names = await backfillAuthorNames(uid, token);
    await backfillChannelNames(uid, token);
    await backfillLoginNames(uid, token);
    await backfillTextMentions(uid, token);
    await normalizePeople(uid, token);
    await backfillPermalinks(uid, token);
    if (names.unresolved > 0) console.warn('[slack-refresh] не удалось получить имя для ID:', names.unresolved);
  } catch (e: any) {
    console.error('[slack-refresh] backfill names failed:', e?.message ?? e);
  }
}
