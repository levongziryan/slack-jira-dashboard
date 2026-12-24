// Полное обновление Slack на поддельных Slack, модели и базе: что попало в упоминания, предложения и отложенные.
import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetDb, useFakePrisma } from './helpers/fake-prisma';
import { ANTHROPIC, fakeFetch, llmText } from './helpers/fake-fetch';

process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
process.env.OWNER_NAME = 'Иван Петров';
delete process.env.ALLOW_ENV_CREDENTIALS;
const db = useFakePrisma();
const ME = 'UME000001';
const ANNA = 'UANNA0001';
const C = 'C0GENERAL';
const now = Math.floor(Date.now() / 1000);
const at = (hoursAgo: number) => `${now - hoursAgo * 3600}.000100`;
const T = { mention: at(5), own: at(4), ownInThread: at(3), root: at(6), threadReply: at(2), pinned: at(7) };
const link = (ts: string, thread = '') => `https://w.slack.com/archives/${C}/p${ts.replace('.', '')}${thread ? `?thread_ts=${thread}&cid=${C}` : ''}`;
const match = (ts: string, user: string, text: string, thread = '') =>
  ({ ts, user, username: 'login', text, channel: { id: C, name: 'general' }, permalink: link(ts, thread) });

// Что Slack отдаёт в тесте; каждый тест может поменять.
let slack: { mentions: any[]; own: any[]; replies: any[]; reactions: any[]; history?: any[]; repliesError?: string; ask?: boolean; soon?: boolean; searchError?: string; modelDown?: boolean; ownError?: string };
let net: ReturnType<typeof fakeFetch>;
let userSeq = 0;
let uid = '';

beforeEach(() => {
  resetDb(db);
  uid = `u${++userSeq}`; // настройки кэшируются по пользователю, поэтому каждый тест со своим
  process.env.SLACK_USER_TOKEN = `xoxp-test-${'0'.repeat(10)}${userSeq}`;
  slack = {
    mentions: [match(T.mention, ANNA, `<@${ME}> подготовлю доступ к базе завтра`)],
    own: [match(T.own, ME, 'проверю отчёт и напишу'), match(T.ownInThread, ME, 'ок, сделаю', T.root)],
    replies: [
      { ts: T.root, user: ANNA, text: 'нужно обновить таблицу до пятницы' },
      { ts: T.ownInThread, user: ME, text: 'ок, сделаю' },
      { ts: T.threadReply, user: ANNA, text: 'тогда я пришлю исходные данные вечером' },
    ],
    reactions: [],
  };
  net = fakeFetch({
    'https://slack.com/api/auth.test': () => ({ ok: true, user_id: ME, url: 'https://w.slack.com/' }),
    'https://slack.com/api/search.messages': (u) => {
      const mine = u.searchParams.get('query')!.startsWith('from:');
      if (!mine && slack.searchError) return { ok: false, error: slack.searchError };
      if (mine && slack.ownError) return { ok: false, error: slack.ownError };
      return { ok: true, messages: { matches: mine ? slack.own : slack.mentions, paging: { pages: 1 } } };
    },
    'https://slack.com/api/reactions.list': () => ({ ok: true, items: slack.reactions, paging: { pages: 1 } }),
    'https://slack.com/api/reactions.get': () => ({ ok: true, message: { reactions: [{ name: 'pushpin', users: [ME], count: 1 }] } }),
    'https://slack.com/api/reactions.remove': () => ({ ok: true }),
    'https://slack.com/api/conversations.replies': () => (slack.repliesError ? { ok: false, error: slack.repliesError } : { ok: true, messages: slack.replies }),
    'https://slack.com/api/conversations.history': () => ({ ok: true, messages: slack.history ?? [] }),
    'https://slack.com/api/users.info': (u) => ({ ok: true, user: { real_name: u.searchParams.get('user') === ANNA ? 'Анна Смирнова' : 'Иван Петров' } }),
    'https://slack.com/api/users.list': () => ({ ok: true, members: [] }),
    // Модель находит обещание в каждом сообщении.
    [ANTHROPIC]: (_u, init) => {
      if (slack.modelDown) return new Response('{"error":{"message":"перегрузка"}}', { status: 529 });
      const ids = [...init.body.messages[0].content.matchAll(/^\[(\d+)\]/gm)].map((m: any) => Number(m[1]));
      const direction = init.body.system.includes('Ищи только "incoming"') ? 'incoming' : 'mine';
      return llmText(JSON.stringify({ promises: ids.map((i) => ({ i, promise: true, direction, ask: direction === 'mine' && !!slack.ask, soon: direction === 'mine' && !!slack.soon, who: '', action: `дело ${i}`, why: 'обещал', confidence: 0.9 })) }));
    },
  });
});
afterEach(() => net.restore());

async function refresh() {
  const { POST } = await import('@/app/api/slack-refresh/route');
  const { internalToken } = await import('@/lib/internal-auth');
  const res = await POST(new Request('http://localhost/api/slack-refresh', {
    method: 'POST', headers: { 'x-internal-token': internalToken(), 'x-internal-user': uid },
  }));
  return { status: res.status, body: await res.json() };
}
const promise = (id: string) => db.promise.find((p) => p.id === id);
const reacted = (ts: string, ...names: string[]) =>
  ({ channel: C, message: { ts, user: ANNA, text: 'важное сообщение', permalink: link(ts), reactions: names.map((name) => ({ name, users: [ME] })) } });

test('упоминание, мои обещания, входящее по тегу и из треда', async () => {
  const { status, body } = await refresh();
  assert.equal(status, 200);
  assert.equal(body.warning, null);
  assert.equal(body.incomingError, null);
  assert.equal(db.mention.length, 1);
  assert.equal(db.mention[0].author, 'Анна Смирнова');
  assert.deepEqual(db.promise.map((p) => p.id).sort(),
    [`S-${T.own}`, `S-${T.ownInThread}`, `SI-${T.mention}`, `SI-${T.root}`, `SI-${T.threadReply}`].sort());
  assert.ok(db.promise.every((p) => p.status === 'suggested' && p.userId === uid));
  assert.equal(promise(`S-${T.ownInThread}`)!.threadTs, T.root);
  assert.equal(promise(`SI-${T.mention}`)!.toWhom, 'мне');
  assert.equal(promise(`SI-${T.threadReply}`)!.author, 'Анна Смирнова');
  assert.equal(promise(`SI-${T.threadReply}`)!.permalink, link(T.threadReply, T.root));
  assert.deepEqual([body.newMentions, body.suggested, body.incomingSuggested], [1, 2, 3]);
  assert.equal(db.errorLog.length, 0);
});

test('повторное обновление не дублирует записи и не вызывает модель', async () => {
  await refresh();
  const before = db.promise.length;
  const calls = net.calls.filter((c) => c.url === ANTHROPIC).length;
  const { body } = await refresh();
  assert.equal(db.promise.length, before);
  assert.equal(db.mention.length, 1);
  assert.equal(net.calls.filter((c) => c.url === ANTHROPIC).length, calls);
  assert.deepEqual([body.newMentions, body.suggested, body.incomingSuggested], [0, 0, 0]);
});

test('модель недоступна: упоминания сохранены, предупреждение есть, сообщения разберутся в следующий раз', async () => {
  slack.modelDown = true;
  const { status, body } = await refresh();
  assert.equal(status, 200);
  assert.match(body.warning, /анализ обязательств/);
  assert.ok(body.incomingError);
  assert.equal(db.mention.length, 1);
  assert.equal(db.promise.length, 0);
  assert.equal(db.analyzedMessage.filter((a) => !a.id.startsWith('__')).length, 0);
  assert.equal(db.errorLog.length, 3);
  slack.modelDown = false;
  await refresh();
  assert.equal(db.promise.length, 5);
});

test('пин попадает в отложенные, следующая ✅ закрывает его и снимает пин', async () => {
  slack.reactions = [reacted(T.pinned, 'pushpin')];
  const first = await refresh();
  assert.deepEqual([first.body.savedCount, first.body.newSaved], [1, 1]);
  assert.equal(db.savedItem[0].id, `${C}-${T.pinned}`);
  assert.equal(db.savedItem[0].handled, false);
  assert.equal(db.savedItem[0].channel, 'general');
  assert.equal(db.savedItem[0].author, 'Анна Смирнова');

  slack.reactions = [reacted(T.pinned, 'pushpin', 'white_check_mark')];
  await refresh();
  assert.equal(db.savedItem[0].handled, true);
  const removed = net.calls.filter((c) => c.url.endsWith('/reactions.remove')).map((c) => c.body.name);
  assert.deepEqual(removed, ['pushpin']);
});

test('новый пин на обработанной записи возвращает её в работу и снимает ✅', async () => {
  await refresh(); // разовые шаги выполнены
  db.savedItem.push({ userId: uid, id: `${C}-${T.pinned}`, ts: T.pinned, channelId: C, channel: 'general', author: 'Анна Смирнова', text: 'важное', permalink: link(T.pinned), threadTs: null, handled: true, handledAt: new Date(), savedAt: new Date() });
  slack.reactions = [reacted(T.pinned)];
  await refresh();
  slack.reactions = [reacted(T.pinned, 'pushpin', 'white_check_mark')];
  await refresh();
  // Разовая обработка старых пинов завершена в первом обновлении с пином, поэтому здесь пин только снят.
  assert.equal(db.savedItem[0].handled, true);
  await refresh();
  assert.equal(db.savedItem[0].handled, false);
  assert.ok(net.calls.some((c) => c.url.endsWith('/reactions.remove') && c.body.name === 'white_check_mark'));
});

test('упоминание с пином, уже обработанное, живёт только в отложенных', async () => {
  db.mention.push({ userId: uid, id: T.mention, ts: T.mention, channelId: C, channel: 'general', author: 'Анна Смирнова', text: 'x', permalink: link(T.mention), datetime: new Date(), handled: true, handledSource: 'manual', deleted: false, queued: false, threadTs: null });
  slack.reactions = [reacted(T.mention, 'bookmark')];
  await refresh();
  assert.equal(db.mention[0].handledSource, 'saved');
  assert.equal(db.savedItem.length, 1);
});

test('✅ на моём сообщении закрывает принятое обещание', async () => {
  await refresh();
  promise(`S-${T.own}`)!.status = 'active';
  slack.reactions = [reacted(T.own, 'white_check_mark')];
  const { body } = await refresh();
  assert.equal(promise(`S-${T.own}`)!.status, 'completed');
  assert.equal(body.reconciled.promises, 1);
});

test('настройки: выбранные каналы, стоп-слова, выключенные предложения, правило «Не предлагать»', async () => {
  const set = (key: string, value: string) => db.userSetting.push({ userId: uid, key, value });
  set('SLACK_STOP_WORDS', 'отчёт');
  set('SUGGEST_SLACK_INCOMING', 'off');
  await refresh();
  assert.deepEqual(db.promise.map((p) => p.id), [`S-${T.ownInThread}`]);

  resetDb(db);
  uid += 'b';
  db.suggestRule.push({ userId: uid, source: 'slack', type: 'channel', value: C });
  await refresh();
  assert.equal(db.promise.length, 0);
  assert.equal(db.mention.length, 1);

  resetDb(db);
  uid += 'c';
  set('SLACK_CHANNELS', 'C0OTHER01');
  await refresh();
  assert.equal(db.mention.length, 0);
});

test('дата начала загрузки попадает в запрос поиска', async () => {
  db.userSetting.push({ userId: uid, key: 'SLACK_SYNC_SINCE', value: '2026-12-10' });
  await refresh();
  const q = net.calls.filter((c) => c.url.includes('search.messages')).map((c) => new URL(c.url).searchParams.get('query'));
  assert.deepEqual(q, [`<@${ME}> after:2026-12-09`, `from:<@${ME}> after:2026-12-09`]);
});

test('ошибки Slack: поиск упоминаний останавливает обновление, поиск своих сообщений нет', async () => {
  slack.searchError = 'invalid_auth';
  const bad = await refresh();
  assert.equal(bad.status, 502);
  assert.match(bad.body.error, /invalid_auth/);
  slack.searchError = undefined;
  slack.ownError = 'ratelimited';
  const part = await refresh();
  assert.equal(part.status, 200);
  assert.match(part.body.warning, /ratelimited/);
  assert.equal(db.mention.length, 1);
});

// Один мой вопрос, заданный hours часов назад, без других сообщений.
function onlyQuestion(hours: number, thread = '') {
  const ts = at(hours);
  Object.assign(slack, { mentions: [], own: [match(ts, ME, `<@${ANNA}> когда пришлёшь данные?`, thread)], ask: true, history: [],
    replies: [{ ts, user: ME, text: `<@${ANNA}> когда пришлёшь данные?` }] });
  return ts;
}

test('свежий вопрос придержан: предложения нет, через сутки без ответа появляется без повторного вызова модели', async () => {
  const ts = onlyQuestion(3);
  const first = await refresh();
  assert.equal(promise(`S-${ts}`)!.status, 'held');
  assert.equal(promise(`S-${ts}`)!.ask, true);
  assert.deepEqual([first.body.suggested, first.body.suggestedTotal], [0, 0]);
  const calls = net.calls.filter((c) => c.url === ANTHROPIC).length;

  promise(`S-${ts}`)!.datetime = new Date(Date.now() - 25 * 3600_000);
  promise(`S-${ts}`)!.createdAt = new Date(0);
  const second = await refresh();
  assert.equal(promise(`S-${ts}`)!.status, 'suggested');
  assert.ok(promise(`S-${ts}`)!.createdAt.getTime() > Date.now() - 60_000); // попадёт в дайджест как новое
  assert.deepEqual([second.body.suggested, second.body.suggestedTotal], [1, 1]);
  assert.equal(net.calls.filter((c) => c.url === ANTHROPIC).length, calls);
});

test('на вопрос ответили в треде или следующим сообщением в канале: предложения не будет', async () => {
  let ts = onlyQuestion(30);
  slack.replies.push({ ts: at(29), user: ANNA, text: 'сегодня' });
  await refresh();
  assert.equal(promise(`S-${ts}`)!.status, 'answered');

  resetDb(db);
  ts = onlyQuestion(30);
  slack.history = [{ ts: at(28), user: ANNA, text: 'сегодня' }];
  const { body } = await refresh();
  assert.equal(promise(`S-${ts}`)!.status, 'answered');
  assert.equal(body.suggested, 0);
});

test('Slack не дал проверить ответ: временный сбой ждёт следующего раза, без прав вопрос показывается', async () => {
  let ts = onlyQuestion(30);
  slack.repliesError = 'ratelimited';
  await refresh();
  assert.equal(promise(`S-${ts}`)!.status, 'held');
  promise(`S-${ts}`)!.datetime = new Date(Date.now() - 80 * 3600_000); // сбой длится трое суток
  await refresh();
  assert.equal(promise(`S-${ts}`)!.status, 'suggested');

  resetDb(db);
  ts = onlyQuestion(30);
  slack.repliesError = 'missing_scope';
  await refresh();
  assert.equal(promise(`S-${ts}`)!.status, 'suggested');
});

test('канал заглушили, пока вопрос ждал ответа: предложения не будет', async () => {
  const ts = onlyQuestion(3);
  await refresh();
  promise(`S-${ts}`)!.datetime = new Date(Date.now() - 25 * 3600_000);
  db.suggestRule.push({ userId: uid, source: 'slack', type: 'channel', value: C });
  await refresh();
  assert.deepEqual([promise(`S-${ts}`)!.status, promise(`S-${ts}`)!.rejectReason], ['rejected', 'rule']);
});

// «Сейчас гляну» hours часов назад; без расписания рабочими считаются все часы.
function onlySoon(hours: number, thread = '') {
  const ts = at(hours);
  Object.assign(slack, { mentions: [], own: [match(ts, ME, 'сейчас гляну и напишу', thread)], soon: true, history: [], replies: [{ ts, user: ME, text: 'сейчас гляну и напишу' }] });
  return ts;
}

test('дело на сейчас: придержано 4 часа, без моих новых сообщений предлагается', async () => {
  const ts = onlySoon(3);
  const first = await refresh();
  assert.deepEqual([promise(`S-${ts}`)!.status, promise(`S-${ts}`)!.ask, first.body.suggested], ['held', false, 0]);
  promise(`S-${ts}`)!.datetime = new Date(Date.now() - 5 * 3600_000);
  slack.history = [{ ts: at(2), user: ANNA, text: 'спасибо' }]; // чужое сообщение ничего не значит
  const { body } = await refresh();
  assert.deepEqual([promise(`S-${ts}`)!.status, body.suggested], ['suggested', 1]);
});

test('дело на сейчас: я написал позже в том же треде или канале, предложения не будет', async () => {
  let ts = onlySoon(5.5, T.root);
  slack.replies.push({ ts: at(5), user: ME, text: 'посмотрел, всё верно' });
  await refresh();
  assert.equal(promise(`S-${ts}`)!.status, 'answered');

  resetDb(db);
  ts = onlySoon(5.5, T.root); // в треде больше ничего нет, сообщение в канале к нему не относится
  slack.history = [{ ts: at(5), user: ME, text: 'другая тема' }];
  await refresh();
  assert.equal(promise(`S-${ts}`)!.status, 'suggested');

  resetDb(db);
  ts = onlySoon(6);
  slack.history = [{ ts: at(5), user: ME, text: 'посмотрел' }];
  await refresh();
  assert.equal(promise(`S-${ts}`)!.status, 'answered');
});

test('дело на сейчас вечером ждёт рабочих часов из расписания', async () => {
  const set = (key: string, value: string) => db.userSetting.push({ userId: uid, key, value });
  const day = new Date(Date.now() - 6 * 3600_000).getUTCDay() || 7;
  set('SCHEDULE_TZ', 'UTC');
  set('SCHEDULE_DAYS', String(((day + 2) % 7) + 1)); // рабочий день ещё не наступил
  const ts = onlySoon(6);
  await refresh();
  assert.equal(promise(`S-${ts}`)!.status, 'held');
});
