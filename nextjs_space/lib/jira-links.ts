// Связь обещаний с задачами Jira: ключ из текста или сохранённый, статус задачи, создание задачи.
import { getJiraConfig } from '@/lib/config';
import { fetchProjects, jiraFetch, jiraRequest, type JiraProject } from '@/lib/jira';
import { readCache, writeCache } from '@/lib/jira-cache';

export type LinkedIssue = { key: string; summary: string; status: string; done: boolean; url: string };
type PromiseText = { id: string; jiraKey: string; action: string; sourceText: string; permalink: string };

export const ISSUE_KEY = /^[A-Z][A-Z0-9_]{1,19}-\d{1,9}$/;

// Ключ берётся только из существующих проектов, иначе «UTF-8» и «COVID-19» стали бы задачами.
// Несколько разных задач в исходном сообщении: непонятно, о какой обещание, связи нет.
export function promiseIssueKey(p: PromiseText, projects: Set<string>): string {
  if (p.jiraKey) return p.jiraKey;
  const keys = (text: string) =>
    [...new Set([...text.matchAll(/(?<![A-Za-z0-9_-])([A-Z][A-Z0-9_]{1,19})-(\d{1,9})(?![A-Za-z0-9_-])/g)].filter((m) => projects.has(m[1])).map((m) => m[0]))];
  if (p.id.startsWith('J')) {
    const own = p.permalink.match(/\/browse\/([A-Z][A-Z0-9_]*-\d+)/)?.[1];
    if (own) return own;
  }
  const inAction = keys(p.action);
  if (inAction.length) return inAction[0];
  const inSource = keys(p.sourceText);
  return inSource.length === 1 ? inSource[0] : '';
}

// Список проектов из базы; если его ещё не загружали, берётся из Jira один раз.
export async function jiraProjects(userId: string): Promise<JiraProject[]> {
  const saved = await readCache<{ projects: JiraProject[] }>(userId, 'projects');
  if (saved?.data?.projects?.length) return saved.data.projects;
  const projects = await fetchProjects(userId);
  await writeCache(userId, 'projects', { projects });
  return projects;
}

const TTL = 10 * 60_000;
const cache = new Map<string, { at: number; issue: LinkedIssue | null }>(); // null: задачи нет или нет доступа

// Статусы задач одним запросом. Ответ живёт 10 минут: список обещаний перечитывается часто.
async function loadIssues(userId: string, baseUrl: string, keys: string[]): Promise<Map<string, LinkedIssue>> {
  const id = (key: string) => `${userId}|${baseUrl}|${key}`;
  const stale = keys.filter((k) => !((cache.get(id(k))?.at ?? 0) > Date.now() - TTL));
  for (let n = 0; n < stale.length; n += 100) {
    const part = stale.slice(n, n + 100);
    // validateQuery=false: несуществующий ключ не роняет весь запрос
    const q = new URLSearchParams({ jql: `key in (${part.join(',')})`, maxResults: '100', fields: 'summary,status', validateQuery: 'false' });
    const d = await jiraFetch(`/rest/api/2/search?${q}`, userId);
    const found = new Map<string, any>((d.issues ?? []).map((i: any) => [i.key, i]));
    if (cache.size > 5000) cache.clear();
    for (const key of part) {
      const i = found.get(key);
      cache.set(id(key), {
        at: Date.now(),
        issue: i ? { key, summary: i.fields?.summary ?? '', status: i.fields?.status?.name ?? '', done: i.fields?.status?.statusCategory?.key === 'done', url: `${baseUrl}/browse/${key}` } : null,
      });
    }
  }
  return new Map(keys.flatMap((k) => { const x = cache.get(id(k))?.issue; return x ? [[k, x] as const] : []; }));
}

// available: Jira подключена, из обещания можно создать задачу.
export async function linkedIssues(userId: string, promises: PromiseText[]): Promise<{ available: boolean; links: Record<string, LinkedIssue> }> {
  const cfg = await getJiraConfig(userId);
  if (!cfg) return { available: false, links: {} };
  const projects = new Set((await jiraProjects(userId)).map((p) => p.key));
  const keyOf = new Map(promises.map((p) => [p.id, promiseIssueKey(p, projects)]));
  const keys = [...new Set([...keyOf.values()].filter(Boolean))];
  const issues = keys.length ? await loadIssues(userId, cfg.baseUrl, keys) : new Map<string, LinkedIssue>();
  return { available: true, links: Object.fromEntries([...keyOf].flatMap(([id, k]) => (issues.has(k) ? [[id, issues.get(k)!]] : []))) };
}

export async function issueTypes(userId: string, project: string): Promise<string[]> {
  const d = await jiraFetch(`/rest/api/2/project/${encodeURIComponent(project)}`, userId);
  return (d.issueTypes ?? []).filter((t: any) => !t.subtask).map((t: any) => String(t.name));
}

// Jira объясняет отказ в теле ответа: { errorMessages, errors: { поле: причина } }.
export function jiraErrorText(message: string): string {
  const body = message.match(/^Jira \d+: ([\s\S]*)$/)?.[1];
  try {
    const d = JSON.parse(body ?? '');
    const parts = [...(d.errorMessages ?? []), ...Object.entries(d.errors ?? {}).map(([f, t]) => `${f}: ${t}`)];
    if (parts.length) return `Jira: ${parts.join('; ')}`;
  } catch {}
  return message;
}

export async function createIssue(userId: string, f: { project: string; type: string; summary: string; description: string; assignToMe: boolean }): Promise<string> {
  const me = f.assignToMe ? await jiraFetch('/rest/api/2/myself', userId) : null;
  const d: any = await jiraRequest('POST', '/rest/api/2/issue', {
    fields: {
      project: { key: f.project },
      issuetype: { name: f.type },
      summary: f.summary,
      description: f.description,
      // Jira Server узнаёт человека по name, облачная по accountId
      ...(me ? { assignee: me.accountId ? { accountId: me.accountId } : { name: me.name } } : {}),
    },
  }, userId);
  if (!ISSUE_KEY.test(String(d?.key ?? ''))) throw new Error('Jira не вернула ключ созданной задачи');
  return d.key;
}
