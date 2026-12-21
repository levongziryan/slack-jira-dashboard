// Статус и обзор задачи одним вызовом модели (3.10, шаг 2): разбор ответа, имена, хранение обзора.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetDb, useFakePrisma } from './helpers/fake-prisma';
import { ANTHROPIC, fakeFetch, llmText } from './helpers/fake-fetch';

process.env.JIRA_BASE_URL = 'https://jira.test';
process.env.JIRA_PAT = 'test-pat';
process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
process.env.OWNER_NAME = 'Иван Петров';
delete process.env.SLACK_USER_TOKEN;
const db = useFakePrisma();
let uid = '';
let n = 0;
let answer: () => unknown;
let calls: { url: string; body: any }[] = [];
const now = new Date().toISOString();
const old = new Date(Date.now() - 10 * 86400000).toISOString();

beforeEach(() => {
  resetDb(db);
  uid = `jr${++n}`;
  ({ calls } = fakeFetch({
    'https://jira.test/rest/api/2/issue/DEMO-1/remotelink': () => [],
    'https://jira.test/rest/api/2/issue/DEMO-1': () => ({
      key: 'DEMO-1',
      fields: {
        summary: 'Отчёт', status: { name: 'В работе' }, description: 'описание', updated: now, created: old,
        assignee: { displayName: 'Иван Петров' }, reporter: { displayName: 'Анна Смирнова' },
        comment: { comments: [
          { created: old, author: { displayName: 'Анна Смирнова', name: 'anna' }, body: 'старое обсуждение' },
          { created: now, author: { displayName: 'Анна Смирнова', name: 'anna' }, body: 'жду данные' },
        ] },
      },
      changelog: { histories: [{ created: now, author: { displayName: 'Иван Петров' }, items: [{ field: 'status', fromString: 'Открыта', toString: 'В работе' }] }] },
    }),
    'https://jira.test/rest/api/2/myself': () => ({ name: 'ivan', displayName: 'Иван Петров' }),
    [ANTHROPIC]: () => answer(),
  }));
});

const llmCalls = () => calls.filter((c) => c.url.startsWith(ANTHROPIC));

test('один вызов модели: статус и обзор за период, имена по правилам', async () => {
  const { buildStatus } = await import('@/lib/jira-status');
  answer = () => llmText(JSON.stringify({
    status: 'Анна Смирнова ждёт данные', artifactIds: [],
    statusChange: 'Переведена: Открыта → В работе', activity: 'Анна Смирнова запросила данные', nextAction: 'Отправить данные',
  }));
  const { item, overview } = await buildStatus(uid, 'DEMO-1', { days: 14 });
  assert.equal(llmCalls().length, 1);
  assert.equal(item.text, 'А.Смирнова ждёт данные');
  assert.deepEqual(overview, { key: 'DEMO-1', statusChange: 'Переведена: Открыта → В работе', activity: 'А.Смирнова запросила данные', nextAction: 'Отправить данные' });
  // период 14 дней: в запрос попадает и комментарий 10-дневной давности, и правила обоих полей
  const prompt = JSON.stringify(llmCalls()[0].body);
  assert.match(prompt, /старое обсуждение/);
  assert.match(prompt, /ПРАВИЛА ОБЗОРА ЗА ПЕРИОД/);
  assert.match(prompt, /ПРАВИЛА СТАТУСА/);
});

test('период 3 дня: статусу всё равно нужны 7 дней, старше недели комментарии не идут', async () => {
  const { buildStatus } = await import('@/lib/jira-status');
  answer = () => llmText(JSON.stringify({ status: 'Ждём данные', artifactIds: [] }));
  const { overview } = await buildStatus(uid, 'DEMO-1', { days: 3 });
  const prompt = JSON.stringify(llmCalls()[0].body);
  assert.doesNotMatch(prompt, /старое обсуждение/);
  // модель не вернула поля обзора: статус принят, обзор пустой
  assert.deepEqual(overview, { key: 'DEMO-1', statusChange: 'Без изменений', activity: '', nextAction: '' });
});

test('разбор ответа: битый JSON, поля обзора достаются регулярками', async () => {
  const { parseStatusJson } = await import('@/lib/jira-status');
  const p = parseStatusJson('```json\n{"status":"Согласовали договор","artifactIds":["A1"],"statusChange":"Без изменений","activity":"Обсудили \\"сроки\\"","nextAction":"Подписать",}\n```')!;
  assert.equal(p.status, 'Согласовали договор');
  assert.deepEqual(p.ids, ['A1']);
  assert.equal(p.nextAction, 'Подписать');
  const broken = parseStatusJson('{"status":"Ждём ответ", "activity":"Провели встречу", "nextAction":"Нет данных" oops')!;
  assert.equal(broken.status, 'Ждём ответ');
  assert.equal(broken.activity, 'Провели встречу');
  assert.equal(parseStatusJson('{"status":""}'), null);
});

test('обзор: замена после всех статусов, одна задача добавляется только в обзор того же периода', async () => {
  const { saveOverview, mergeOverviewItem, readOverview } = await import('@/lib/jira-report');
  const it = (key: string, activity = key) => ({ key, statusChange: 'Без изменений', activity, nextAction: '' });
  await saveOverview(uid, 7, [it('DEMO-1'), it('DEMO-2')]);
  assert.equal(await mergeOverviewItem(uid, 7, it('DEMO-2', 'новое')), true);
  assert.equal(await mergeOverviewItem(uid, 14, it('DEMO-3')), false);
  const o = (await readOverview(uid))!;
  assert.deepEqual(Object.keys(o.items).sort(), ['DEMO-1', 'DEMO-2']);
  assert.equal(o.items['DEMO-2'].activity, 'новое');
  assert.equal(o.days, 7);
});

test('обзор: запись прежнего формата читается', async () => {
  const { readOverview } = await import('@/lib/jira-report');
  db.jiraCache.push({ userId: uid, kind: 'report', updatedAt: new Date(), payload: { days: 14, generatedAt: now, sections: [{ project: 'Демо', issues: [{ key: 'DEMO-2', activity: 'Провели встречу' }] }] } });
  const o = (await readOverview(uid))!;
  assert.equal(o.days, 14);
  assert.equal(o.items['DEMO-2'].activity, 'Провели встречу');
});
