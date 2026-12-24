import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetDb, useFakePrisma } from './helpers/fake-prisma';
import { ANTHROPIC, fakeFetch, llmText } from './helpers/fake-fetch';

process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
process.env.OWNER_NAME = 'Иван Петров';
delete process.env.ALLOW_ENV_CREDENTIALS;
const db = useFakePrisma();
const LEVELS = { mine: 0.6, incoming: 0.6 };
const item = (i: number, author = 'Иван Петров') => ({ i, where: '#общий', author, date: '2026-12-18T10:00:00Z', text: `сообщение ${i}` });
const yes = (i: number, extra: object = {}) => ({ i, promise: true, direction: 'mine', who: '', action: 'сделаю', condition: '', deadline: '', why: 'сам сказал', confidence: 0.9, ...extra });

let net: ReturnType<typeof fakeFetch>;
function model(...answers: (string | Response)[]) {
  let n = 0;
  net = fakeFetch({ [ANTHROPIC]: () => { const a = answers[Math.min(n++, answers.length - 1)]; return typeof a === 'string' ? llmText(a) : a.clone(); } });
}
async function detect(items: any[], kind: any = 'slack-mine', levels: any = LEVELS) {
  const { detectPromises } = await import('@/lib/promise-detect');
  return detectPromises(items, kind, 'u1', levels);
}
beforeEach(() => resetDb(db));
afterEach(() => net?.restore());

test('обычный ответ: обещание найдено, оба сообщения отмечены разобранными', async () => {
  model(JSON.stringify({ promises: [yes(0, { deadline: '2026-12-20' }), { i: 1, promise: false }] }));
  const r = await detect([item(0), item(1)]);
  assert.equal(r.error, undefined);
  assert.deepEqual(Object.keys(r.out), ['0']);
  assert.equal(r.out[0].deadline, '2026-12-20');
  assert.deepEqual([...r.okIdx], [0, 1]);
});

test('ответ в ```json и с лишней запятой разбирается', async () => {
  model('```json\n{"promises":[{"i":0,"promise":true,"action":"проверю","confidence":0.8,},]}\n```');
  assert.equal((await detect([item(0)])).out[0].action, 'проверю');
});

test('обрезанный ответ: целые записи сохраняются, остальные сообщения уйдут на повтор', async () => {
  const full = JSON.stringify({ promises: [yes(0), yes(1), yes(2)] });
  model(full.slice(0, full.lastIndexOf('"action"')));
  const r = await detect([item(0), item(1), item(2)]);
  assert.deepEqual(Object.keys(r.out), ['0', '1']);
  assert.deepEqual([...r.okIdx], [0, 1]);
});

test('кавычки внутри текста ломают одну запись, а не весь ответ', async () => {
  model('{"promises":[{"i":0,"promise":true,"action":"проверю "отчёт"","confidence":0.9},{"i":1,"promise":true,"action":"напишу","confidence":0.9}]}');
  const r = await detect([item(0), item(1)]);
  assert.deepEqual(Object.keys(r.out), ['1']);
  assert.deepEqual([...r.okIdx], [1]);
});

test('не JSON: вторая попытка с большим лимитом, затем ошибка без отметки', async () => {
  model('извините, не могу');
  const r = await detect([item(0)]);
  assert.match(r.error ?? '', /не разобран/);
  assert.equal(r.okIdx.size, 0);
  assert.deepEqual(net.calls.map((c) => c.body.max_tokens), [6000, 12000]);
});

test('вторая попытка удалась: результат есть, ошибки нет', async () => {
  model('мусор', JSON.stringify({ promises: [yes(0)] }));
  const r = await detect([item(0)]);
  assert.equal(r.error, undefined);
  assert.equal(r.out[0].action, 'сделаю');
});

test('порог уверенности и неверный срок', async () => {
  model(JSON.stringify({ promises: [yes(0, { confidence: 0.5 }), yes(1, { deadline: 'завтра' })] }));
  const r = await detect([item(0), item(1)]);
  assert.deepEqual(Object.keys(r.out), ['1']);
  assert.equal(r.out[1].deadline, '');
  assert.equal(r.okIdx.has(0), true, 'слабое обещание разобрано, повторять не нужно');
});

test('чужой текст не становится моим обещанием', async () => {
  model(JSON.stringify({ promises: [yes(0), yes(1, { direction: 'incoming' })] }));
  const r = await detect([item(0, 'Анна Смирнова'), item(1, 'Анна Смирнова')], 'telegram');
  assert.deepEqual(Object.keys(r.out), ['1']);
});

test('номер вне порции пропускается, порции по 10', async () => {
  model(JSON.stringify({ promises: [yes(99)] }));
  const r = await detect(Array.from({ length: 11 }, (_, i) => item(i)));
  assert.equal(net.calls.length, 2);
  assert.deepEqual(r.out, {});
});

test('выключенное направление не вызывает модель', async () => {
  model('{}');
  const r = await detect([item(0)], 'slack-mine', { mine: null, incoming: 0.6 });
  assert.equal(net.calls.length, 0);
  assert.equal(r.okIdx.size, 0);
});

test('направление не указано: во входящих Slack обещание не теряется', async () => {
  model(JSON.stringify({ promises: [yes(0, { direction: undefined })] }));
  assert.equal((await detect([item(0, 'Анна Смирнова')], 'slack-incoming')).out[0].direction, 'incoming');
  net.restore();
  model(JSON.stringify({ promises: [yes(0, { direction: undefined })] }));
  assert.equal((await detect([item(0)])).out[0].direction, 'mine');
});

test('вопрос и дело на сейчас бывают только моими, вопрос важнее', async () => {
  model(JSON.stringify({ promises: [yes(0, { ask: true, soon: true }), yes(1, { soon: true }), yes(2)] }));
  const r = await detect([item(0), item(1), item(2)]);
  assert.deepEqual([0, 1, 2].map((i) => [r.out[i].ask, r.out[i].soon]), [[true, false], [false, true], [false, false]]);
  net.restore();
  model(JSON.stringify({ promises: [yes(0, { direction: 'incoming', ask: true, soon: true })] }));
  const inc = (await detect([item(0, 'Анна Смирнова')], 'slack-incoming')).out[0];
  assert.deepEqual([inc.ask, inc.soon], [false, false]);
});
