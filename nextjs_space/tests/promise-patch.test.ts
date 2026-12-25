// Изменение обещаний и его отмена; распознавание свайпа.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetDb, useFakePrisma } from './helpers/fake-prisma';
import { fakeFetch } from './helpers/fake-fetch';
import { canStartSwipe, swipeAxis, swipeResult } from '@/lib/swipe';

process.env.SLACK_USER_TOKEN = `xoxp-test-${'1'.repeat(12)}`;
const db = useFakePrisma();
let net: ReturnType<typeof fakeFetch>;
const slackCalls = () => net.calls.map((c) => c.url.split('/api/')[1]);
const add = (id: string, data = {}) => db.promise.push({
  userId: 'u', id, ts: '1.1', channelId: 'C1', permalink: '', status: 'suggested', deadline: '', deleted: false, completedSource: null, rejectReason: '', ...data,
});

beforeEach(() => {
  resetDb(db);
  net = fakeFetch({ 'https://slack.com/api/reactions.': () => ({ ok: true }) });
});

test('«Уже сделано» ставит ✅, отмена снимает и возвращает в предложения', async () => {
  const { applyPromisePatch } = await import('@/lib/promise-patch');
  add('S-1');
  const r = await applyPromisePatch('u', 'S-1', { status: 'completed' });
  assert.equal(r?.slackSynced, true);
  assert.equal(db.promise[0].completedSource, 'manual');
  await applyPromisePatch('u', 'S-1', { status: 'suggested', deleted: false });
  assert.equal(db.promise[0].status, 'suggested');
  assert.equal(db.promise[0].completedSource, null);
  assert.deepEqual(slackCalls(), ['reactions.add', 'reactions.remove']);
});

test('отклонение и его отмена не трогают Slack, причина не остаётся', async () => {
  const { applyPromisePatch } = await import('@/lib/promise-patch');
  add('S-1');
  await applyPromisePatch('u', 'S-1', { status: 'rejected', rejectReason: 'not_promise' });
  assert.equal(db.promise[0].rejectReason, 'not_promise');
  await applyPromisePatch('u', 'S-1', { status: 'suggested' });
  assert.equal(db.promise[0].rejectReason, '');
  assert.deepEqual(slackCalls(), []);
});

test('Jira, Telegram и чужие записи: Slack не вызывается, чужое не меняется', async () => {
  const { applyPromisePatch } = await import('@/lib/promise-patch');
  add('J-1'); add('T-1'); add('S-9', { userId: 'other' });
  for (const id of ['J-1', 'T-1']) assert.equal((await applyPromisePatch('u', id, { status: 'completed' }))?.slackSynced, null);
  assert.equal(await applyPromisePatch('u', 'S-9', { status: 'completed' }), null);
  assert.equal(db.promise[2].status, 'suggested');
  assert.deepEqual(slackCalls(), []);
});

test('«Вернуть» из скрытого: предложение с отметкой и новым днём, отмена скрывает снова', async () => {
  const { applyPromisePatch } = await import('@/lib/promise-patch');
  for (const status of ['held', 'answered']) {
    resetDb(db);
    add('S-1', { status, createdAt: new Date(0) });
    await applyPromisePatch('u', 'S-1', { status: 'suggested' });
    assert.deepEqual([db.promise[0].status, db.promise[0].restoredFrom], ['suggested', status]);
    assert.ok(db.promise[0].createdAt.getTime() > Date.now() - 60_000);
    await applyPromisePatch('u', 'S-1', { status: 'hidden' });
    assert.deepEqual([db.promise[0].status, db.promise[0].restoredFrom], [status, '']);
  }
  assert.deepEqual(slackCalls(), []);
});

test('отмена «Вернуть» не скрывает разобранное и обычные предложения', async () => {
  const { applyPromisePatch } = await import('@/lib/promise-patch');
  add('S-1', { status: 'answered' }); add('S-2');
  await applyPromisePatch('u', 'S-1', { status: 'suggested' });
  await applyPromisePatch('u', 'S-1', { status: 'active' });
  assert.equal((await applyPromisePatch('u', 'S-1', { status: 'hidden' }))?.status, 'active');
  assert.equal(db.promise[0].restoredFrom, 'answered'); // отметка для замера остаётся
  assert.equal((await applyPromisePatch('u', 'S-2', { status: 'hidden' }))?.status, 'suggested');
});

test('неверные данные отклоняются до записи', async () => {
  const { patchError } = await import('@/lib/promise-patch');
  assert.equal(patchError({ status: 'active', deadline: '2026-12-31' }), null);
  assert.equal(patchError({ deadline: '' }), null);
  assert.ok(patchError({ status: 'done' }));
  assert.ok(patchError({ status: 'held' })); // служебные статусы снаружи не ставятся
  assert.ok(patchError({ rejectReason: 'rule' }));
  assert.ok(patchError({ deadline: 'завтра' }));
});

test('свайп: направление, прокрутка, порог и край экрана', () => {
  assert.equal(swipeAxis(5, 3), null);
  assert.equal(swipeAxis(30, 8), 'x');
  assert.equal(swipeAxis(20, 18), 'y');
  assert.equal(swipeResult(60), null);
  assert.equal(swipeResult(90), 'right');
  assert.equal(swipeResult(-120), 'left');
  assert.equal(canStartSwipe(10, 390), false);
  assert.equal(canStartSwipe(200, 390), true);
});
