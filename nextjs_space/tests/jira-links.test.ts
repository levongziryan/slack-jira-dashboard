// Связь обещаний с Jira: какой ключ берётся, как показывается статус, что уходит при создании задачи.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetDb, useFakePrisma } from './helpers/fake-prisma';
import { fakeFetch } from './helpers/fake-fetch';

process.env.JIRA_BASE_URL = 'https://jira.test';
process.env.JIRA_PAT = 'test-pat';
const db = useFakePrisma();
let net: ReturnType<typeof fakeFetch>;
let uid = '';
let n = 0;
const p = (id: string, o = {}) => ({ id, jiraKey: '', action: '', sourceText: '', permalink: '', ...o });

beforeEach(() => {
  resetDb(db);
  uid = `jl${++n}`;
  net = fakeFetch({
    'https://jira.test/rest/api/2/project': () => [{ key: 'DEMO', name: 'Демо' }],
    'https://jira.test/rest/api/2/search': () => ({ issues: [{ key: 'DEMO-1', fields: { summary: 'Отчёт', status: { name: 'Готово', statusCategory: { key: 'done' } } } }] }),
    'https://jira.test/rest/api/2/myself': () => ({ name: 'ivan' }),
    'https://jira.test/rest/api/2/issue': () => ({ key: 'DEMO-7' }),
  });
});

test('ключ: сохранённый важнее текста, чужие сочетания не подходят', async () => {
  const { promiseIssueKey } = await import('@/lib/jira-links');
  const projects = new Set(['DEMO']);
  assert.equal(promiseIssueKey(p('S-1', { jiraKey: 'DEMO-9', action: 'сделать DEMO-1' }), projects), 'DEMO-9');
  assert.equal(promiseIssueKey(p('S-1', { action: 'сделать DEMO-1, потом DEMO-2' }), projects), 'DEMO-1');
  assert.equal(promiseIssueKey(p('S-1', { action: 'перевести файл в UTF-8' }), projects), '');
  assert.equal(promiseIssueKey(p('S-1', { sourceText: 'https://jira.test/browse/DEMO-3 посмотрю' }), projects), 'DEMO-3');
  assert.equal(promiseIssueKey(p('S-1', { sourceText: 'DEMO-3 и DEMO-4 посмотрю' }), projects), '');
  assert.equal(promiseIssueKey(p('J-x', { permalink: 'https://jira.test/browse/DEMO-5?focusedCommentId=1', action: 'как в DEMO-1' }), projects), 'DEMO-5');
});

test('статусы: один запрос на список, повтор берётся из памяти, ненайденная задача не показывается', async () => {
  const { linkedIssues } = await import('@/lib/jira-links');
  const list = [p('S-1', { action: 'DEMO-1' }), p('S-2', { action: 'DEMO-404' }), p('S-3')];
  const r = await linkedIssues(uid, list);
  assert.deepEqual(Object.keys(r.links), ['S-1']);
  assert.equal(r.links['S-1'].done, true);
  assert.equal(r.links['S-1'].url, 'https://jira.test/browse/DEMO-1');
  await linkedIssues(uid, list);
  assert.equal(net.calls.filter((c) => c.url.includes('/search')).length, 1);
});

test('создание: поля задачи и понятная ошибка Jira', async () => {
  const { createIssue, jiraErrorText } = await import('@/lib/jira-links');
  assert.equal(await createIssue(uid, { project: 'DEMO', type: 'Задача', summary: 'Отчёт', description: 'текст', assignToMe: true }), 'DEMO-7');
  assert.deepEqual(net.calls.at(-1)!.body.fields, { project: { key: 'DEMO' }, issuetype: { name: 'Задача' }, summary: 'Отчёт', description: 'текст', assignee: { name: 'ivan' } });
  assert.equal(jiraErrorText('Jira 400: {"errorMessages":[],"errors":{"components":"Укажите компонент"}}'), 'Jira: components: Укажите компонент');
  assert.equal(jiraErrorText('Jira 502: <html>'), 'Jira 502: <html>');
});
