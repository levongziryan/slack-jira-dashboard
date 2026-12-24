// Мои вопросы другим людям: что считается ответом, куда попадает вопрос и что о нём видно дальше.
import test from 'node:test';
import assert from 'node:assert/strict';
import { answeredInChannel, answeredInTelegram, answeredInThread, waitedEnough, type TgMsg } from '@/lib/questions';
import { groupWaiting, reminderText } from '@/lib/waiting';
import { collectDigest, digestText } from '@/lib/digest';
import { computeMetrics } from '@/lib/metrics';
import { buildSystemPrompt } from '@/lib/promise-prompt';

const ME = 'UME000001', ANNA = 'UANNA0001', OLEG = 'UOLEG0001';

test('сутки ожидания', () => {
  const now = Date.parse('2026-12-24T12:00:00Z');
  assert.equal(waitedEnough(new Date('2026-12-23T12:00:00Z'), now), true);
  assert.equal(waitedEnough(new Date('2026-12-23T12:01:00Z'), now), false);
});

test('тред Slack: ответ - следующее сообщение другого человека, не бота и не моё', () => {
  const q = { ts: '100.1', user: ME, text: 'когда готово?' };
  assert.equal(answeredInThread('100.1', ME, [{ ts: '99.1', user: ANNA, text: 'раньше' }, q, { ts: '101.1', user: ME, text: '?' }]), false);
  assert.equal(answeredInThread('100.1', ME, [q, { ts: '101.1', user: 'UBOT00001', bot_id: 'B1', text: 'напоминание' }]), false);
  assert.equal(answeredInThread('100.1', ME, [q, { ts: '101.1', user: ANNA, text: 'завтра' }]), true);
});

test('Slack вне треда: в личной переписке любой ответ, в канале от упомянутого или с моим именем', () => {
  const q = { ts: '100.1', text: `<@${ANNA}|anna> когда готово?`, direct: false };
  const m = (user: string, text = 'текст') => [{ ts: '101.1', user, text }];
  assert.equal(answeredInChannel(q, ME, m(OLEG)), false);
  assert.equal(answeredInChannel(q, ME, m(ANNA)), true);
  assert.equal(answeredInChannel(q, ME, m(OLEG, `<@${ME}> завтра`)), true);
  assert.equal(answeredInChannel({ ...q, text: 'когда готово?', direct: true }, ME, m(OLEG)), true);
});

test('Telegram: ответ на вопрос, обращение ко мне, сообщение того, кого я спросил', () => {
  const msg = (id: number, o: Partial<TgMsg> = {}): TgMsg => ({ id, out: false, senderId: '7', username: 'oleg_kim', text: 'да', replyTo: null, mentionsMe: false, ...o });
  const own = msg(10, { out: true, senderId: '1', username: 'me', text: '@anna_s когда готово?' });
  const q = { id: 10, text: own.text, direct: false };
  assert.equal(answeredInTelegram(q, [own, msg(11)]), false);
  assert.equal(answeredInTelegram(q, [own, msg(9, { username: 'anna_s' })]), false); // раньше вопроса
  assert.equal(answeredInTelegram(q, [own, msg(11, { username: 'Anna_S' })]), true);
  assert.equal(answeredInTelegram(q, [own, msg(11, { replyTo: 10 })]), true);
  assert.equal(answeredInTelegram(q, [own, msg(11, { mentionsMe: true })]), true);
  assert.equal(answeredInTelegram({ ...q, direct: true }, [own, msg(11)]), true);
  // спросил ответом на сообщение Олега, без @
  const reply = { ...own, text: 'а когда?', replyTo: 8 };
  assert.equal(answeredInTelegram({ ...q, text: 'а когда?' }, [msg(8), reply, msg(11)]), true);
  assert.equal(answeredInTelegram({ ...q, text: 'а когда?' }, [msg(8), reply, msg(11, { senderId: '9' })]), false);
});

test('«Жду»: напоминание цитирует вопрос', () => {
  const it = (id: string, question?: string) => ({ id, person: 'Анна', action: 'Жду ответа', deadline: '', channel: '', permalink: '', datetime: id, question });
  assert.equal(groupWaiting([it('1', 'когда готово?')], '2026-12-24')[0].items.length, 1);
  assert.equal(reminderText([it('1', 'когда готово?')], '2026-12-24'), 'Привет! Напомню про мой вопрос «когда готово?»');
  assert.equal(reminderText([it('1', 'когда готово?'), it('2', 'кто идёт?')], '2026-12-24'), 'Привет! Напомню про мои вопросы:\n- когда готово?\n- кто идёт?');
  assert.match(reminderText([it('1', 'когда готово?'), it('2')], '2026-12-24'), /- мой вопрос «когда готово\?»\n- Жду ответа$/);
});

test('дайджест и метрики: вопрос не моё обещание, придержанный не считается предложением', () => {
  const p = (id: string, o: object = {}) => ({ id, action: 'Жду ответа', toWhom: 'Анна', author: '', channel: 'general', deadline: '2026-12-20', status: 'active', createdAt: new Date('2026-12-22T10:00:00Z'), ...o });
  const d = collectDigest([p('S-1', { ask: true }), p('S-2')], '2026-12-24', new Date('2026-12-23T00:00:00Z'));
  assert.deepEqual([d.overdue, d.waitingOverdue].map((x) => x.map((i) => i.id)), [['S-2'], ['S-1']]);
  assert.match(digestText(d, '24.12.2026', 'u'), /• Анна: Жду ответа \(срок был 20\.12\)/);

  const row = (id: string, status: string, ask = true) => ({ id, ask, status, rejectReason: '', deleted: false, deadline: '', datetime: new Date('2026-12-22T10:00:00Z'), createdAt: new Date('2026-12-22T10:00:00Z'), completedAt: null, completedSource: null });
  const m = computeMetrics({ now: new Date('2026-12-24T10:00:00Z'), visits: [], visitsSince: null, usage: [], usageSince: null,
    promises: [row('S-1', 'held'), row('S-2', 'answered'), row('S-3', 'active'), row('S-4', 'suggested'), row('S-5', 'active', false)] });
  assert.deepEqual(m.sources.map((s) => [s.key, s.accepted, s.pending]), [['S', 2, 1]]);
  assert.equal(m.now.active, 1);
});

test('промпт спрашивает у модели, вопрос это или моё обещание', () => {
  const p = buildSystemPrompt('slack-mine', '2026-12-24', 'Иван Петров', { definition: '', examples: { accepted: [], notPromise: [] } });
  assert.match(p, /- ask: только для mine\. true, если Иван Петров сам ничего не обещает/);
  assert.match(p, /"ask":false/);
});
