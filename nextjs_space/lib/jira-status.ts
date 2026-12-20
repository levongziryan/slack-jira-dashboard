// Статусы Jira: анализ задач (открытых и изменённых за период), ссылок Slack из них и артефактов, генерация текста статуса.
import { getSlackToken } from '@/lib/config';
import { jiraFetch, searchIssues, jiraBaseUrl } from '@/lib/jira';
import { llmChatCompletion } from '@/lib/llm';
import { resolveSlackNames } from '@/lib/slack-users';
import { personalize } from '@/lib/names';
import { minskPeriod } from '@/lib/dashboard-title';
import { getOwnerNames, getJiraConfig } from '@/lib/config';

// Периоды вкладки «Отчёт Jira», в днях.
export const STATUS_PERIODS = [3, 7, 14] as const;
export const DEFAULT_STATUS_DAYS = 7;
export const statusDays = (v: unknown): number => {
  const n = Number(v);
  return (STATUS_PERIODS as readonly number[]).includes(n) ? n : DEFAULT_STATUS_DAYS;
};

export interface Artifact {
  id: string;
  title: string;
  url: string;
  kind: string;       // Документ, Файл, Jira, Confluence, Код, Ссылка
  source: string;     // Jira / Slack
  date: string;       // ISO
  author: string;
  isNew: boolean;
}

export interface SlackLinkInfo {
  url: string;
  ok: boolean;
  reason?: string;    // missing_scope, not_in_channel, channel_not_found и т.п.
  messages: number;
}

export interface StatusItem {
  key: string;
  summary: string;
  jiraStatus: string;
  duedate: string | null;
  text: string;       // готовый статус (без даты)
  edited?: string;    // правка пользователя; заменяет text, новая генерация её сбрасывает
  date: string;       // dd.mm.yyyy
  artifacts: Artifact[];
  slackLinks: SlackLinkInfo[];
  slackAccess: 'ok' | 'missing_scope' | 'no_token' | 'none';
  sinceDate: string;  // ISO: с какого момента артефакты считаются новыми
  generatedAt: string;
  commentedAt?: string;
}

const SLACK_LINK_RE = /https?:\/\/[\w.-]+\.slack\.com\/archives\/([A-Z0-9]+)\/p(\d{10})(\d{6})(\?[^\s)\]|>"'<]*)?/g;
const URL_RE = /https?:\/\/[^\s)\]|>"'<]+/g;

// Длинный текст режем с середины: начало и конец (в конце комментария обычно итог).
const headTail = (s: string, n: number) => {
  const t = s ?? '';
  return t.length > n ? `${t.slice(0, Math.floor(n / 2))} [...] ${t.slice(-Math.floor(n / 2))}` : t;
};
const trunc = (s: string, n: number) => ((s ?? '').length > n ? (s ?? '').slice(0, n) + '…' : (s ?? ''));

export interface StatusIssue { key: string; summary: string; status: string; done: boolean; updated: string; project: string }

// Задачи владельца для статусов: все открытые плюс любые, изменённые за период (в том числе закрытые).
// Проекты берутся из настройки JIRA_REPORT_PROJECTS; пустая настройка означает все проекты.
export async function listStatusIssues(userId: string, days: number): Promise<{ issues: StatusIssue[]; projects: string[] }> {
  const projects = (await getJiraConfig(userId))?.reportProjects ?? [];
  const projPart = projects.length ? ` AND project in (${projects.join(',')})` : '';
  const jql = `assignee = currentUser()${projPart} AND (statusCategory != Done OR updated >= -${statusDays(days)}d) ORDER BY updated DESC`;
  const issues: StatusIssue[] = [];
  for (let start = 0; start < 500; start += 100) {
    const d = await searchIssues(jql, start, 100, '', 'key,summary,status,updated,project', userId);
    for (const i of d.issues ?? []) {
      issues.push({
        key: i.key,
        summary: i.fields?.summary ?? '',
        status: i.fields?.status?.name ?? '',
        done: i.fields?.status?.statusCategory?.key === 'done',
        updated: i.fields?.updated ?? '',
        project: i.fields?.project?.name || i.fields?.project?.key || i.key.split('-')[0],
      });
    }
    if ((d.issues ?? []).length < 100 || issues.length >= (d.total ?? 0)) break;
  }
  return { issues, projects };
}

function kindOfUrl(url: string, base: string): string {
  const u = url.toLowerCase();
  if (/docs\.google\.com|drive\.google\.com|sharepoint|onedrive|notion\.so|dropbox/.test(u)) return 'Документ';
  if (/\/wiki\/|\/display\/|confluence/.test(u)) return 'Confluence';
  if (base && u.startsWith(base.toLowerCase()) && /\/browse\//.test(u)) return 'Jira';
  if (/gitlab|github|bitbucket/.test(u)) return 'Код';
  if (/figma\.com|miro\.com/.test(u)) return 'Дизайн';
  return 'Ссылка';
}

function cleanSlackText(t: string, names: Map<string, string>): string {
  return (t ?? '')
    .replace(/<@([UW][A-Z0-9]+)>/g, (_m, id) => names.get(id) ?? 'кто-то')
    .replace(/<(https?:[^|>]+)\|([^>]+)>/g, '$1 ($2)')
    .replace(/<(https?:[^>]+)>/g, '$1')
    .replace(/<#[A-Z0-9]+\|([^>]+)>/g, '#$1')
    .trim();
}

async function readSlackThread(token: string, channel: string, ts: string, threadTs: string | null) {
  const res = await fetch(
    `https://slack.com/api/conversations.replies?channel=${channel}&ts=${encodeURIComponent(threadTs || ts)}&limit=100`,
    { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
  );
  const d = await res.json().catch(() => ({}));
  return d as any;
}

// Разбор ответа модели; при битом JSON достаём поля регулярками.
function parseStatusJson(raw: string): { status: string; ids: string[] } | null {
  let t = raw.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  try {
    const p = JSON.parse(t.replace(/,(\s*[}\]])/g, '$1'));
    const status = String(p?.status ?? '').trim();
    if (!status) return null;
    return { status, ids: Array.isArray(p?.artifactIds) ? p.artifactIds.map(String) : [] };
  } catch {
    const m = t.match(/"status"\s*:\s*"([\s\S]*?)"\s*,\s*"artifactIds"/) ?? t.match(/"status"\s*:\s*"([\s\S]*?)"\s*\}/);
    if (!m) return null;
    const ids = [...(t.match(/"artifactIds"\s*:\s*\[([^\]]*)\]/)?.[1] ?? '').matchAll(/"(A\d+)"/g)].map((x) => x[1]);
    return { status: m[1].replace(/\\n/g, ' ').trim(), ids };
  }
}

export async function buildStatus(userId: string, key: string, opts: { sinceIso?: string } = {}): Promise<StatusItem> {
  const base = await jiraBaseUrl(userId);
  const issue = await jiraFetch(
    `/rest/api/2/issue/${encodeURIComponent(key)}?expand=changelog&fields=summary,status,description,comment,attachment,duedate,created,updated,assignee,reporter`,
    userId,
  );
  const f = issue.fields ?? {};
  let remote: any[] = [];
  try { remote = await jiraFetch(`/rest/api/2/issue/${encodeURIComponent(key)}/remotelink`, userId); } catch {}

  const comments: { date: string; author: string; login: string; body: string }[] = (f.comment?.comments ?? []).map((c: any) => ({
    date: c.updated || c.created, author: c.author?.displayName ?? '', login: c.author?.name || c.author?.key || c.author?.accountId || '', body: c.body ?? '',
  }));
  // Владелец токена Jira: его последний комментарий служит основой статуса.
  let me: any = null;
  try { me = await jiraFetch('/rest/api/2/myself', userId); } catch {}
  const myLogins = [me?.name, me?.key, me?.accountId].filter(Boolean);
  const isMine = (c: { author: string; login: string }) => (myLogins.length ? myLogins.includes(c.login) : !!me?.displayName && c.author === me.displayName);
  const sinceIso = opts.sinceIso || new Date(Date.now() - 14 * 86400000).toISOString();
  const isNew = (iso: string) => !!iso && new Date(iso) >= new Date(sinceIso);

  // Артефакты-кандидаты: вложения и внешние ссылки Jira, затем файлы и ссылки из тредов Slack.
  const artifacts: Artifact[] = [];
  const seenUrls = new Set<string>();
  const addArtifact = (a: Omit<Artifact, 'id' | 'isNew'>) => {
    const k = a.url || `${a.source}:${a.title}:${a.date}`;
    if (seenUrls.has(k)) return;
    seenUrls.add(k);
    artifacts.push({ ...a, id: `A${artifacts.length + 1}`, isNew: isNew(a.date) });
  };

  for (const a of f.attachment ?? []) {
    addArtifact({ title: a.filename, url: a.content ?? '', kind: 'Файл', source: 'Jira', date: a.created, author: a.author?.displayName ?? '' });
  }
  for (const r of remote ?? []) {
    const url = r?.object?.url ?? '';
    if (url && !/slack\.com\/archives/.test(url)) addArtifact({ title: r.object?.title || url, url, kind: kindOfUrl(url, base), source: 'Jira', date: f.updated, author: '' });
  }
  const textSources: { text: string; date: string; author: string }[] = [
    { text: f.description ?? '', date: f.created, author: f.reporter?.displayName ?? '' },
    ...comments.map((c) => ({ text: c.body, date: c.date, author: c.author })),
  ];
  const slackRefs = new Map<string, { channel: string; ts: string; threadTs: string | null; url: string }>();
  for (const t of textSources) {
    for (const m of t.text.matchAll(SLACK_LINK_RE)) {
      const url = m[0];
      const thr = (m[4] ?? '').match(/thread_ts=(\d+\.\d+)/)?.[1] ?? null;
      if (!slackRefs.has(url)) slackRefs.set(url, { channel: m[1], ts: `${m[2]}.${m[3]}`, threadTs: thr, url });
    }
    for (const m of t.text.matchAll(URL_RE)) {
      const url = m[0].replace(/[.,;]+$/, '');
      if (/slack\.com\/archives/.test(url)) continue;
      if (url.includes(`/browse/${key}`)) continue;
      addArtifact({ title: url.replace(/^https?:\/\//, '').slice(0, 80), url, kind: kindOfUrl(url, base), source: 'Jira', date: t.date, author: t.author });
    }
  }

  // Треды Slack по ссылкам из задачи. Для чтения нужны права history; без них анализируем только Jira.
  const token = await getSlackToken(userId);
  const slackLinks: SlackLinkInfo[] = [];
  const slackBlocks: string[] = [];
  let access: StatusItem['slackAccess'] = slackRefs.size === 0 ? 'none' : token ? 'ok' : 'no_token';
  if (token && slackRefs.size > 0) {
    const raw: { url: string; msgs: any[] }[] = [];
    for (const ref of slackRefs.values()) {
      const d = await readSlackThread(token, ref.channel, ref.ts, ref.threadTs);
      if (!d?.ok) {
        slackLinks.push({ url: ref.url, ok: false, reason: String(d?.error ?? 'error'), messages: 0 });
        if (d?.error === 'missing_scope') access = 'missing_scope';
        continue;
      }
      const msgs: any[] = d.messages ?? [];
      slackLinks.push({ url: ref.url, ok: true, messages: msgs.length });
      raw.push({ url: ref.url, msgs });
    }
    const ids = raw.flatMap((r) => r.msgs.flatMap((m) => [m.user, ...(String(m.text ?? '').match(/<@([UW][A-Z0-9]+)>/g) ?? []).map((x) => x.slice(2, -1))])).filter(Boolean);
    const names = ids.length ? await resolveSlackNames(token, ids) : new Map<string, string>();
    for (const r of raw) {
      const lines: string[] = [];
      for (const m of r.msgs.slice(-40)) {
        const iso = new Date(Number(m.ts) * 1000).toISOString();
        const who = names.get(m.user) ?? m.username ?? 'кто-то';
        const text = cleanSlackText(m.text ?? '', names);
        if (Number(m.ts) * 1000 >= Date.now() - 7 * 86400000) lines.push(`[${iso.slice(0, 10)} ${who}] ${trunc(text, 700)}`);
        for (const fl of m.files ?? []) {
          addArtifact({ title: fl.title || fl.name || 'файл', url: fl.permalink ?? '', kind: 'Файл', source: 'Slack', date: iso, author: who });
        }
        for (const u of text.matchAll(URL_RE)) {
          const url = u[0].replace(/[.,;)]+$/, '');
          if (/slack\.com\/archives/.test(url)) continue;
          addArtifact({ title: url.replace(/^https?:\/\//, '').slice(0, 80), url, kind: kindOfUrl(url, base), source: 'Slack', date: iso, author: who });
        }
      }
      slackBlocks.push(`Тред ${r.url} (сообщения за последние 7 дней):\n${lines.join('\n') || 'нет'}`);
    }
  }

  const changes = (issue.changelog?.histories ?? []).slice(-10)
    .map((h: any) => `[${String(h.created).slice(0, 10)} ${h.author?.displayName ?? ''}] ${(h.items ?? []).map((i: any) => `${i.field}: ${i.fromString ?? 'нет'} -> ${i.toString ?? 'нет'}`).join(', ')}`)
    .join('\n');

  const people = [...new Set<string>([f.assignee?.displayName, f.reporter?.displayName, ...comments.map((c) => c.author)].filter(Boolean))];
  const owner = await getOwnerNames(userId);
  const today = minskPeriod().todayRu;

  // Основа статуса: последний комментарий владельца токена (прошлый недельный статус).
  // Остальные комментарии берутся только за 7 дней до даты генерации.
  const weekAgo = Date.now() - 7 * 86400000;
  const baseIdx = comments.map(isMine).lastIndexOf(true);
  const baseComment = baseIdx >= 0 ? comments[baseIdx] : undefined;
  const weekComments = comments.filter((c, i) => i !== baseIdx && c.date && new Date(c.date).getTime() >= weekAgo).slice(-25);
  const fmtComment = (c: { date: string; author: string; body: string }, max: number) => `[${c.date?.slice(0, 10)} ${c.author}] ${headTail(c.body, max)}`;

  const artifactText = artifacts.slice(0, 30)
    .map((a) => `${a.id} | ${a.kind} | ${a.title} | ${a.source} | ${a.date?.slice(0, 10)} | ${a.author || '-'} | ${a.isNew ? 'новый' : 'ранее'}`)
    .join('\n') || 'нет';

  const prompt = `Ты пишешь краткий статус по задаче Jira для еженедельного отчёта руководителю проектного офиса. Статус добавляется в комментарий к задаче.

ПРАВИЛА:
1. 2-4 предложения утвердительным языком от первого лица множественного числа: "Запросили...", "Получили...", "Согласовали...", "Подготовили...". Формулировки источника важнее автора: если в тексте действие описано как "мы ..." ("мы его отпустили"), пиши "мы" и не заменяй на "я", даже если комментарий написал ${owner.primary || 'автор статуса'}. "Я" используй только если в тексте действие прямо описано от первого лица единственного числа ("я отправил").
2. Только факты из данных ниже: без догадок, без причин и мотивов, которых там нет. Основа статуса: базовый комментарий (последний комментарий ${me?.displayName || "автора статуса"}). Автор пишет его корректно, поэтому сохраняй его формулировки, исполнителя действия ("внесли", "получили", "ждём"), числа, названия и смысл: не переписывай, не уточняй и не дополняй его по описанию, старым комментариям или Slack. Относительные слова времени из базового комментария ("завтра", "на следующей неделе") переводи в дату относительно даты комментария, остальное не меняй. К основе добавляй только то, что произошло за последние 7 дней по комментариям, изменениям и сообщениям Slack за эти дни: ответ, решение, новый документ. Если за неделю ничего не произошло, повтори содержание базового комментария (что сделано и чего ждём) без добавлений. Не пиши фразы про отсутствие новых данных ("новых комментариев нет", "в треде нет сообщений"). Описание, история изменений и более старые данные нужны только для контекста: не пересказывай их.
3. Если за последние 7 дней появились артефакты (документы, файлы, ссылки на документацию) или в треде Slack есть новые сообщения, отрази их коротко: что обсудили и к чему пришли. Старые сообщения треда не пересказывай.
4. Остальных людей пиши как "И.Фамилия" (например, "Т.Тажетдинов"), без полного имени. Без канцелярита, без слов "указано", "отмечено", "зафиксировано".
5. В artifactIds перечисли id артефактов из списка, которые реально относятся к статусу (появились недавно или важны для него). Новые id не выдумывай.

Ответь строго в JSON: {"status":"","artifactIds":[""]}

Задача: ${key} | ${f.summary}
Статус в Jira: ${f.status?.name} | Срок: ${f.duedate || 'нет'} | Обновлена: ${String(f.updated).slice(0, 10)}
Артефакты считаются новыми с ${sinceIso.slice(0, 10)}.

Описание:
${headTail(f.description ?? '', 2500) || 'нет'}

Базовый комментарий (последний комментарий ${me?.displayName || "автора статуса"}):
${baseComment ? fmtComment(baseComment, 2400) : 'нет'}

Комментарии за 7 дней до ${today} (кроме базового, от старых к новым):
${weekComments.map((c) => fmtComment(c, 1500)).join('\n') || 'нет'}

Изменения в задаче (последние):
${changes || 'нет'}

${slackBlocks.length ? slackBlocks.join('\n\n') : 'Треды Slack: нет доступных'}

Артефакты-кандидаты (id | вид | название | источник | дата | автор | новизна):
${artifactText}`;

  let status = '';
  let ids: string[] = [];
  let lastErr = '';
  // Лимит с запасом: модель может "думать" перед ответом, при 1500 токенах ответ иногда не успевал начаться.
  for (const maxTokens of [4000, 8000]) {
    const llmRes = await llmChatCompletion({
      messages: [{ role: 'user', content: prompt }],
      max_tokens: maxTokens,
      response_format: { type: 'json_object' },
    }, userId, 'status', 'reports');
    if (!llmRes.ok) throw new Error(`Модель не ответила (HTTP ${llmRes.status})`);
    const d: any = await llmRes.json().catch(() => null);
    const raw = String(d?.choices?.[0]?.message?.content ?? '');
    if (!raw.trim()) { lastErr = 'пустой ответ модели'; continue; }
    const parsed = parseStatusJson(raw);
    if (parsed) { status = parsed.status; ids = parsed.ids; break; }
    lastErr = 'ответ модели не разобран';
  }
  // Ошибку не подменяем текстом "Новых данных нет": пользователь должен видеть сбой.
  if (!status) throw new Error(lastErr || 'модель не вернула статус');

  const chosen = ids.length ? artifacts.filter((a) => ids.includes(a.id)) : artifacts.filter((a) => a.isNew);
  return {
    key,
    summary: personalize(f.summary ?? '', people, owner.variants),
    jiraStatus: f.status?.name ?? '',
    duedate: f.duedate ?? null,
    text: personalize(status, people, owner.variants),
    date: today,
    artifacts: chosen,
    slackLinks,
    slackAccess: access,
    sinceDate: sinceIso,
    generatedAt: new Date().toISOString(),
  };
}
