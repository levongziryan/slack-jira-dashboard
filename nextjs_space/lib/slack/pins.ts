// Шаг 3: реакции владельца. Пины (🔖, 📌) становятся отложенными, ✅ и ⏳ закрывают и ставят в очередь.
import { prisma } from '@/lib/prisma';
import { loadAnalyzedSet, markAnalyzed } from '@/lib/analyzed';
import { logError } from '@/lib/error-log';
import { ensureCompletedPromise } from '@/lib/promote';
import { buildPermalink, getWorkspaceUrl } from '@/lib/slack-links';
import { fetchReactionMaps, reconcileReactions, removeSavedReactions, setSlackReaction, tsKey, type ReactionMaps } from '@/lib/slack-sync';
import type { SlackRefresh } from '@/lib/slack/context';

type SavedLite = { channelId: string; ts: string };
export type PinsResult = { savedCount: number; newSaved: number; reconciled: { mentions: number; promises: number; saved: number } };

// Итог пишется в out по мере работы: при ошибке на середине видно, что уже сделано.
export async function syncReactions(ctx: SlackRefresh, out: PinsResult): Promise<void> {
  const { uid, token, slackUserId, allowed } = ctx;
  const maps = await fetchReactionMaps(token, slackUserId);
  if (allowed.size > 0) maps.savedItems = maps.savedItems.filter((s) => allowed.has(String(s.channelId).toUpperCase()));
  const sinceTs = ctx.syncSince ? ctx.syncSince.getTime() / 1000 : 0;
  if (sinceTs > 0) maps.savedItems = maps.savedItems.filter((s) => Number(s.ts) >= sinceTs);

  await freezeThreadDone(ctx, maps);
  let toUnpin: SavedLite[] = [];
  if (maps.savedItems.length > 0) {
    toUnpin = await savePins(ctx, maps, out);
    await hidePinned(ctx, maps);
  }
  await moveHandledToCompleted(uid);

  out.reconciled = await reconcileReactions(uid, maps);
  // Запись закрыта через ✅ в Slack: пин снимаем, чтобы следующий пин считался новым.
  for (const it of toUnpin) await removeSavedReactions(token, it.channelId, it.ts, slackUserId);
}

// Разово: записи, закрытые раньше через ✅ на треде, остаются закрытыми.
// Правило "✅ на треде не закрывает пины и обещания" действует только для новых записей.
async function freezeThreadDone({ uid, token, slackUserId }: SlackRefresh, maps: ReactionMaps): Promise<void> {
  const FREEZE_ID = '__thread_done_freeze_v1__';
  if (!(await loadAnalyzedSet(uid, [FREEZE_ID])).set.has(FREEZE_ID)) {
    const ownDone = (ts: string) => maps.done.has(tsKey(ts));
    const threadDone = (t?: string | null) => !!t && maps.done.has(tsKey(t));
    // Обещания: помечаем источник закрытия 'thread', такие записи сверка реакций не открывает.
    const closedP = await prisma.promise.findMany({
      where: { userId: uid, status: 'completed', completedSource: 'reaction' },
      select: { id: true, ts: true, threadTs: true },
    });
    const freezeP = closedP.filter((p) => !ownDone(p.ts) && threadDone(p.threadTs)).map((p) => p.id);
    if (freezeP.length > 0) {
      await prisma.promise.updateMany({ where: { userId: uid, id: { in: freezeP } }, data: { completedSource: 'thread' } });
    }
    // Пины: обработанные записи из треда с ✅, на которых пин ещё стоит. Пин снимаем, запись остаётся обработанной.
    const pinnedIds = maps.savedItems.map((s) => s.id);
    const closedS = pinnedIds.length > 0
      ? await prisma.savedItem.findMany({
          where: { userId: uid, handled: true, id: { in: pinnedIds } },
          select: { id: true, ts: true, threadTs: true, channelId: true },
        })
      : [];
    const freezeS = closedS.filter((x) => !ownDone(x.ts) && threadDone(x.threadTs));
    let freezeOk = true;
    for (const x of freezeS) {
      const r = await removeSavedReactions(token, x.channelId, x.ts, slackUserId);
      if (!r.ok) freezeOk = false;
    }
    const frozen = new Set(freezeS.map((x) => x.id));
    maps.savedItems = maps.savedItems.filter((x) => !frozen.has(x.id));
    if (freezeOk) await markAnalyzed(uid, [FREEZE_ID]);
    else await logError(uid, 'slack: сохранение закрытых пинов', 'Не со всех закрытых записей удалось снять пин, повторю при следующем обновлении');
    console.log('[slack-refresh] thread-done freeze:', JSON.stringify({ promises: freezeP.length, saved: freezeS.length, ok: freezeOk }));
  }
}

// Сохраняет пины в "Отложенные". Возвращает записи, закрытые через ✅, с которых нужно снять пин.
async function savePins({ uid, token, slackUserId }: SlackRefresh, maps: ReactionMaps, out: PinsResult): Promise<SavedLite[]> {
  // Названия каналов берём из уже сохранённых упоминаний.
  const cIds = [...new Set(maps.savedItems.map((s) => s.channelId))];
  const known = await prisma.mention.findMany({
    where: { userId: uid, channelId: { in: cIds } },
    select: { channelId: true, channel: true },
    distinct: ['channelId'],
  });
  const cMap = new Map(known.map((c) => [c.channelId, c.channel]));
  const existingSaved = await prisma.savedItem.findMany({
    where: { userId: uid, id: { in: maps.savedItems.map((s) => s.id) } },
    select: { id: true, handled: true },
  });
  const existingSavedMap = new Map(existingSaved.map((x) => [x.id, x.handled]));

  // Правило: свежий пин на записи, которой нет в дашборде или которая была обработана,
  // возвращает её в активные "Отложенные" и снимает ✅ в Slack, иначе реакция ✅ закрыла бы её снова.
  // Обработанная запись с пином при первом запуске этой логики считается старым состоянием:
  // пин с неё просто снимается (без возврата в активные).
  const MIGRATION_ID = '__saved_repin_v1__';
  const migrationDone = (await loadAnalyzedSet(uid, [MIGRATION_ID])).set.has(MIGRATION_ID);
  let migrationOk = true;
  const closeAndUnpin: SavedLite[] = [];

  const wsUrl = await getWorkspaceUrl(token);
  for (const s of maps.savedItems) {
    s.channel = cMap.get(s.channelId) ?? s.channelId;
    if (!s.permalink) s.permalink = buildPermalink(wsUrl, s.channelId, s.ts, s.threadTs);
    const wasHandled = existingSavedMap.get(s.id); // undefined = записи нет
    const hasDone = maps.done.has(tsKey(s.ts));
    let reactivate = false;

    if (wasHandled === undefined) {
      reactivate = hasDone; // новая запись: ✅ от прошлой жизни сообщения снимаем
    } else if (wasHandled === true) {
      if (migrationDone) reactivate = true;
      else {
        const r = await removeSavedReactions(token, s.channelId, s.ts, slackUserId);
        if (!r.ok) migrationOk = false;
      }
    } else if (hasDone) {
      closeAndUnpin.push({ channelId: s.channelId, ts: s.ts });
    }

    if (reactivate) {
      const okDone = await setSlackReaction(token, s.channelId, s.ts, 'white_check_mark', false);
      if (okDone) maps.done.delete(tsKey(s.ts));
    }

    await prisma.savedItem.upsert({
      where: { userId_id: { userId: uid, id: s.id } },
      update: {
        text: s.text, channel: s.channel, author: s.author, threadTs: s.threadTs,
        ...(s.permalink ? { permalink: s.permalink } : {}),
        ...(reactivate && wasHandled === true ? { handled: false, handledAt: null } : {}),
      },
      create: { ...s, userId: uid, kind: 'bookmark' },
    });
    out.savedCount++;
    if (wasHandled === undefined || (reactivate && wasHandled === true)) out.newSaved++;
  }
  if (!migrationDone && migrationOk) await markAnalyzed(uid, [MIGRATION_ID]);
  return closeAndUnpin;
}

// Обработанные и удалённые упоминания с пином живут только в "Отложенных".
async function hidePinned({ uid }: SlackRefresh, maps: ReactionMaps): Promise<void> {
  const pinnedPairs = maps.savedItems.map((s) => ({ channelId: s.channelId, ts: s.ts }));
  const hideCandidates = await prisma.mention.findMany({
    where: { userId: uid, OR: pinnedPairs, AND: [{ OR: [{ deleted: true }, { handled: true }] }] },
    select: { id: true, handledSource: true },
  });
  const hideIds = hideCandidates
    .filter((m) => m.handledSource !== 'saved' && m.handledSource !== 'promoted')
    .map((m) => m.id);
  // Так же для обещаний: выполненные и удалённые с пином переезжают в "Отложенные".
  const hidePromiseCandidates = await prisma.promise.findMany({
    where: { userId: uid, OR: pinnedPairs, AND: [{ OR: [{ deleted: true }, { status: 'completed' }] }] },
    select: { id: true, completedSource: true },
  });
  const hidePromiseIds = hidePromiseCandidates.filter((x) => x.completedSource !== 'saved').map((x) => x.id);
  if (hidePromiseIds.length > 0) {
    await prisma.promise.updateMany({
      where: { userId: uid, id: { in: hidePromiseIds } },
      data: { deleted: false, deletedAt: null, status: 'completed', completedSource: 'saved' },
    });
  }
  if (hideIds.length > 0) {
    await prisma.mention.updateMany({
      where: { userId: uid, id: { in: hideIds } },
      data: { deleted: false, deletedAt: null, handled: true, handledAt: new Date(), handledSource: 'saved', queued: false },
    });
  }
}

// Разовый перенос всех обработанных (зачёркнутых) отложенных в "Выполненные".
async function moveHandledToCompleted(uid: string): Promise<void> {
  try {
    const DONE_MIG = '__saved_done_to_completed_v1__';
    if (!(await loadAnalyzedSet(uid, [DONE_MIG])).set.has(DONE_MIG)) {
      const handledSaved = await prisma.savedItem.findMany({ where: { userId: uid, handled: true } });
      for (const h of handledSaved) await ensureCompletedPromise(uid, h);
      await markAnalyzed(uid, [DONE_MIG]);
    }
  } catch (e: any) {
    await logError(uid, 'slack: перенос отложенных в выполненные', e);
  }
}
