// Обзор задач за период: разбор ответа модели, запасной вариант, чтение записи прежнего формата.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetDb, useFakePrisma } from './helpers/fake-prisma';
import { ANTHROPIC, fakeFetch, llmText } from './helpers/fake-fetch';

process.env.JIRA_BASE_URL = 'https://jira.test';
process.env.JIRA_PAT = 'test-pat';
process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
process.env.OWNER_NAME = 'Иван Петров';
const db = useFakePrisma();
let uid = '';
let n = 0;
let answer: () => unknown;
const now = new Date().toISOString();

beforeEach(() => {
  resetDb(db);
  uid = `jr${++n}`;
  fakeFetch({
    'https://jira.test/rest/api/2/search': () => ({ issues: [{
      key: 'DEMO-1',
      fields: { summary: 'Отчёт', status: { name: 'В работе' }, project: { key: 'DEMO', name: 'Демо' }, comment: { comments: [{ created: now, author: { displayName: 'Анна Смирнова' }, body: 'жду данные' }] } },
      changelog: { histories: [{ created: now, author: { displayName: 'Иван Петров' }, items: [{ field: 'status', fromString: 'Открыта', toString: 'В работе' }] }] },
    }] }),
    [ANTHROPIC]: () => answer(),
  });
});

test('обзор: имена по правилам, придуманный моделью ключ отбрасывается, результат сохранён', async () => {
  const { generateOverview, readOverview } = await import('@/lib/jira-report');
  answer = () => llmText(JSON.stringify({ issues: [
    { key: 'DEMO-1', statusChange: 'Переведена: Открыта → В работе', activity: 'Анна Смирнова запросила данные', nextAction: 'Уточнить срок' },
    { key: 'DEMO-999', activity: 'выдумка' },
  ] }));
  await generateOverview(uid, 7);
  const o = (await readOverview(uid))!;
  assert.deepEqual(Object.keys(o.items), ['DEMO-1']);
  assert.equal(o.items['DEMO-1'].activity, 'А.Смирнова запросила данные');
  assert.equal(o.days, 7);
  assert.equal(o.fallback, false);
});

test('обзор: модель не ответила, остаются данные Jira', async () => {
  const { generateOverview } = await import('@/lib/jira-report');
  answer = () => new Response('{"error":{"message":"перегрузка"}}', { status: 529 });
  const o = await generateOverview(uid, 7);
  assert.equal(o.fallback, true);
  assert.equal(o.items['DEMO-1'].statusChange, 'Переведена: Открыта → В работе');
  assert.equal(o.items['DEMO-1'].activity, 'Анна Смирнова: жду данные');
});

test('обзор: запись прежнего формата читается', async () => {
  const { readOverview } = await import('@/lib/jira-report');
  db.jiraCache.push({ userId: uid, kind: 'report', updatedAt: new Date(), payload: { days: 14, generatedAt: now, sections: [{ project: 'Демо', issues: [{ key: 'DEMO-2', activity: 'Провели встречу' }] }] } });
  const o = (await readOverview(uid))!;
  assert.equal(o.days, 14);
  assert.equal(o.items['DEMO-2'].activity, 'Провели встречу');
});
