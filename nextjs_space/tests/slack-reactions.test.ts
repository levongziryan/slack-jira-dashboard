import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetDb, useFakePrisma } from './helpers/fake-prisma';

const db = useFakePrisma();
const U = 'u1';
const TS = '1700000000.000100';
const THREAD = '1699999999.000200';

async function load() { return import('@/lib/slack-sync'); }
async function maps(done: string[] = [], queue: string[] = []) {
  const { tsKey } = await load();
  return { done: new Set(done.map(tsKey)), queue: new Set(queue.map(tsKey)), savedItems: [] };
}
beforeEach(() => resetDb(db));

test('эмодзи распознаются вместе с оттенком кожи и регистром', async () => {
  const { classifyEmoji, isSavedEmoji } = await load();
  assert.equal(classifyEmoji('White_Check_Mark::skin-tone-2'), 'done');
  assert.equal(classifyEmoji('hourglass'), 'queue');
  assert.equal(classifyEmoji('thumbsup'), null);
  assert.equal(isSavedEmoji('pushpin'), true);
});

test('состояние: своя реакция, реакция на треде, приоритет «готово» над «в очереди»', async () => {
  const { reactionStateFor } = await load();
  assert.equal(reactionStateFor(TS, null, await maps([TS])), 'done');
  assert.equal(reactionStateFor(TS, THREAD, await maps([THREAD])), 'done');
  assert.equal(reactionStateFor(TS, null, await maps([THREAD])), null);
  assert.equal(reactionStateFor(TS, THREAD, await maps([THREAD], [TS])), 'done');
  assert.equal(reactionStateFor(TS, null, await maps([], [TS])), 'queue');
});

test('корень треда берётся из ссылки', async () => {
  const { threadTsFromPermalink } = await load();
  assert.equal(threadTsFromPermalink(`https://x.slack.com/archives/C1/p1?thread_ts=${THREAD}&cid=C1`), THREAD);
  assert.equal(threadTsFromPermalink('https://x.slack.com/archives/C1/p1'), null);
});

test('✅ на треде закрывает упоминание, но не обещание и не пин', async () => {
  const { reconcileReactions } = await load();
  const base = { userId: U, id: TS, ts: TS, threadTs: THREAD };
  db.mention.push({ ...base, handled: false, handledSource: null, queued: true });
  db.promise.push({ ...base, status: 'active', completedSource: null });
  db.savedItem.push({ ...base, handled: false });
  const r = await reconcileReactions(U, await maps([THREAD]));
  assert.deepEqual(r, { mentions: 1, promises: 0, saved: 0 });
  assert.equal(db.mention[0].handled, true);
  assert.equal(db.mention[0].handledSource, 'reaction');
  assert.equal(db.mention[0].queued, false);
  assert.equal(db.promise[0].status, 'active');
  assert.equal(db.savedItem[0].handled, false);
});

test('своя ✅ закрывает обещание и пин, снятая ✅ открывает обещание снова', async () => {
  const { reconcileReactions } = await load();
  db.promise.push({ userId: U, id: 'S-1', ts: TS, status: 'active', completedSource: null });
  db.savedItem.push({ userId: U, id: 'C1-1', ts: TS, handled: false });
  await reconcileReactions(U, await maps([TS]));
  assert.equal(db.promise[0].status, 'completed');
  assert.equal(db.promise[0].completedSource, 'reaction');
  assert.equal(db.savedItem[0].handled, true);
  await reconcileReactions(U, await maps());
  assert.equal(db.promise[0].status, 'active');
  assert.equal(db.promise[0].completedSource, null);
});

test('закрытое руками, через тред и перенесённое в «Отложенные» не открывается', async () => {
  const { reconcileReactions } = await load();
  for (const [i, source] of ['manual', 'thread', 'saved'].entries()) {
    db.promise.push({ userId: U, id: `S-${i}`, ts: `${i}.1`, status: 'completed', completedSource: source });
  }
  db.mention.push({ userId: U, id: 'm1', ts: '7.1', threadTs: null, handled: true, handledSource: 'manual', queued: false });
  db.mention.push({ userId: U, id: 'm2', ts: '8.1', threadTs: null, handled: true, handledSource: 'saved', queued: false });
  const r = await reconcileReactions(U, await maps());
  assert.deepEqual(r, { mentions: 0, promises: 0, saved: 0 });
});

test('⏳ ставит упоминание в очередь, снятие убирает', async () => {
  const { reconcileReactions } = await load();
  db.mention.push({ userId: U, id: TS, ts: TS, threadTs: null, handled: false, handledSource: null, queued: false });
  await reconcileReactions(U, await maps([], [TS]));
  assert.equal(db.mention[0].queued, true);
  await reconcileReactions(U, await maps());
  assert.equal(db.mention[0].queued, false);
});

test('сверка не трогает записи другого пользователя', async () => {
  const { reconcileReactions } = await load();
  db.promise.push({ userId: 'other', id: 'S-1', ts: TS, status: 'active', completedSource: null });
  await reconcileReactions(U, await maps([TS]));
  assert.equal(db.promise[0].status, 'active');
});
