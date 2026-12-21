export const dynamic = 'force-dynamic';
export const maxDuration = 300;

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { getJiraConfig, getSheetsConfig, getSheetsMarket } from '@/lib/config';
import { jiraBaseUrl, searchIssues } from '@/lib/jira';
import { minskPeriod } from '@/lib/dashboard-title';
import { patchCacheItem, readCache, setCacheItem } from '@/lib/jira-cache';
import { runQueue } from '@/lib/queue';
import { runMaybeAsJob, type JobContext } from '@/lib/jobs';
import { buildStatus, listStatusIssues, statusDays, type StatusItem } from '@/lib/jira-status';
import { mergeOverviewItem, readOverview, saveOverview, type OverviewIssue } from '@/lib/jira-report';
import { logError } from '@/lib/error-log';

const KIND = 'statuses';
const KEY_RE = /^[A-Z][A-Z0-9_]+-\d+$/;
type Saved = { items: Record<string, StatusItem> };

async function load(userId: string): Promise<Saved> {
  const saved = await readCache<Saved>(userId, KIND);
  return saved?.data?.items ? saved.data : { items: {} };
}

// Сохраняем только свою запись, чтобы параллельные запросы не затирали чужие результаты.
async function mergeItem(userId: string, item: StatusItem) {
  await setCacheItem(userId, KIND, item.key, item);
}

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = session.user.id;
  try {
    const cfg = await getJiraConfig(userId);
    if (!cfg) return NextResponse.json({ error: 'Jira не настроена (раздел "Подключения")' }, { status: 400 });
    const days = statusDays(req.nextUrl.searchParams.get('days'));
    const [{ issues, projects }, saved, overview, baseUrl] = await Promise.all([listStatusIssues(userId, days), load(userId), readOverview(userId), jiraBaseUrl(userId)]);
    return NextResponse.json({ projects, days, baseUrl, issues, items: saved.items, overview });
  } catch (e: any) {
    await logError(userId, 'jira/статусы: список', e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = session.user.id;
  const body = await req.json().catch(() => ({}));
  const days = statusDays(body.days);
  // Ключи задач, которые пользователь снял с отчёта; остальные со статусом попадают в таблицу.
  const exclude = new Set<string>(Array.isArray(body.exclude) ? body.exclude.map(String).filter((k: string) => KEY_RE.test(k)) : []);
  if (body.action === 'report') return runMaybeAsJob(req, userId, 'jira-sheets-report', () => fillReport(userId, days, exclude));
  if (body.action === 'all') return runMaybeAsJob(req, userId, 'jira-statuses-all', (ctx) => generateAll(userId, days, !!body.report, ctx));
  const key = String(body?.key ?? '').trim();
  if (!KEY_RE.test(key)) return NextResponse.json({ error: 'Некорректный ключ задачи' }, { status: 400 });
  if (body.action === 'edit') return saveEdit(userId, key, body);
  return runMaybeAsJob(req, userId, `jira-status:${key}`, () => generateStatus(userId, key, days));
}

// Правка текста статуса: хранится рядом с текстом модели и уходит в отчёт вместо него.
async function saveEdit(userId: string, key: string, body: any): Promise<Response> {
  if (typeof body.text !== 'string' || body.text.length > 10_000 || typeof body.generatedAt !== 'string') {
    return NextResponse.json({ error: 'Некорректная правка статуса' }, { status: 400 });
  }
  try {
    const ok = await patchCacheItem(userId, KIND, key, body.generatedAt, { edited: body.text });
    if (!ok) return NextResponse.json({ error: `Статус ${key} уже сгенерирован заново, обновите страницу` }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    await logError(userId, `jira/статусы: правка ${key}`, e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

async function generateStatus(userId: string, key: string, days: number): Promise<Response> {
  try {
    // generate: нижняя граница "новых" артефактов - дата прошлого статуса, иначе 14 дней
    const prev = (await load(userId)).items[key];
    const { item, overview } = await buildStatus(userId, key, { sinceIso: prev?.generatedAt, days });
    await mergeItem(userId, item);
    await mergeOverviewItem(userId, days, overview);
    return NextResponse.json({ item, overview });
  } catch (e: any) {
    await logError(userId, `jira/статусы: ${key}`, e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

// Статусы и обзор за период по всем задачам вкладки на сервере, одним вызовом модели на задачу, по две задачи параллельно;
// при report после них отчёт в таблицу. Работа идёт фоновой задачей: можно закрыть вкладку, прогресс виден при возврате.
async function generateAll(userId: string, days: number, report: boolean, ctx: JobContext): Promise<Response> {
  let issues: { key: string }[];
  try {
    issues = (await listStatusIssues(userId, days)).issues;
  } catch (e: any) {
    await logError(userId, 'jira/статусы: все', e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
  const total = issues.length;
  const failed: { key: string; error: string }[] = [];
  let done = 0;
  await ctx.setProgress({ done, total, failed: 0, stage: 'statuses' });

  // Запись в кэш по очереди: параллельные чтение и запись одной записи теряли бы результаты.
  let saving: Promise<void> = Promise.resolve();
  const save = (item: StatusItem) => (saving = saving.then(() => mergeItem(userId, item)));

  const overviews: OverviewIssue[] = [];
  const buildOne = async (key: string) => {
    try {
      const prev = (await load(userId)).items[key];
      const { item, overview } = await buildStatus(userId, key, { sinceIso: prev?.generatedAt, days });
      overviews.push(overview);
      await save(item);
    } catch (e: any) {
      failed.push({ key, error: String(e?.message ?? e).slice(0, 300) });
      await logError(userId, `jira/статусы: ${key}`, e);
    }
    done += 1;
    await ctx.setProgress({ done, total, failed: failed.length, stage: 'statuses' });
  };
  const stopped = await runQueue(issues.map((i) => i.key), 2, () => ctx.cancelled(), buildOne);
  await saving;
  // Обзор заменяется, только если что-то сгенерировано: иначе прежний обзор лучше пустого.
  let overviewError = '';
  if (overviews.length) {
    try { await saveOverview(userId, days, overviews); }
    catch (e: any) { overviewError = String(e?.message ?? e).slice(0, 300); await logError(userId, 'jira/обзор за период', e); }
  }

  let sheet: any = null;
  if (report && !stopped) {
    await ctx.setProgress({ done, total, failed: failed.length, stage: 'report' });
    const r = await fillReport(userId, days, new Set()); // статусы только что сгенерированы: в отчёт идут все
    sheet = await r.json().catch(() => null);
    if (!r.ok) sheet = { error: sheet?.error ?? 'Отчёт не заполнен' };
  }
  return NextResponse.json({ done, total, failed, stopped, overviewError, report: sheet });
}

const ruDate = (iso?: string | null) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');

// Отправляет в Google Таблицу (через скрипт Apps Script) новую вкладку с датой сегодня: по строке на задачу со статусом.
// Задачи те же, что на вкладке за выбранный период: открытые и изменённые за период, кроме снятых пользователем.
async function fillReport(userId: string, days: number, exclude: Set<string>) {
  try {
    const cfg = await getSheetsConfig(userId);
    if (!cfg) return NextResponse.json({ error: 'Таблица не подключена (раздел "Подключения", Google Таблица)' }, { status: 400 });
    const saved = await load(userId);
    const { issues } = await listStatusIssues(userId, days);
    const generated = issues.filter((i) => saved.items[i.key]);
    if (generated.length === 0) return NextResponse.json({ error: 'Нет сформированных статусов' }, { status: 400 });
    const withStatus = generated.filter((i) => !exclude.has(i.key));
    if (withStatus.length === 0) return NextResponse.json({ error: 'Не выбрано ни одной задачи для отчёта' }, { status: 400 });

    // Даты начала, срока и закрытия; запросы по 100 ключей, иначе Jira вернёт только первую сотню.
    const meta = new Map<string, { created: string; duedate: string; resolved: string }>();
    for (let n = 0; n < withStatus.length; n += 100) {
      const keys = withStatus.slice(n, n + 100).map((i) => i.key).join(',');
      const d = await searchIssues(`key in (${keys})`, 0, 100, '', 'key,created,duedate,resolutiondate', userId);
      for (const i of d.issues ?? []) {
        meta.set(i.key, { created: i.fields?.created ?? '', duedate: i.fields?.duedate ?? '', resolved: i.fields?.resolutiondate ?? '' });
      }
    }

    const base = await jiraBaseUrl(userId);
    const market = await getSheetsMarket(userId);
    // Колонки как на последней странице отчёта: название, рынок, ссылка, статус, дата начала, дедлайн, факт.
    // «Факт» — дата закрытия в Jira, у открытых задач пусто.
    const rows = withStatus.map((i) => {
      const it = saved.items[i.key];
      const m = meta.get(i.key);
      return [it.summary || i.summary, market, `${base}/browse/${i.key}`, it.edited ?? it.text, ruDate(m?.created), ruDate(m?.duedate), i.done ? ruDate(m?.resolved) : ''];
    });
    const today = minskPeriod().todayRu; // дд.мм.гггг
    const tab = today.slice(0, 5);

    const res = await fetch(cfg.url, {
      method: 'POST',
      body: JSON.stringify({ token: cfg.token, tab, rows }),
      redirect: 'follow',
      cache: 'no-store',
      signal: AbortSignal.timeout(60_000),
    });
    const out: any = await res.json().catch(() => null);
    if (!out?.ok) {
      const map: Record<string, string> = { forbidden: 'Скрипт отклонил секрет', 'tab exists': `Вкладка ${tab} уже есть в таблице`, 'bad request': 'Скрипт отклонил данные' };
      const msg = map[out?.error] ?? `Скрипт не принял отчёт: ${String(out?.error ?? 'нет ответа')}`;
      await logError(userId, 'jira/статусы: отчёт в таблицу', msg, { http: res.status, answer: out });
      return NextResponse.json({ error: msg }, { status: 400 });
    }
    return NextResponse.json({ ok: true, tab, rows: rows.length, url: out.url });
  } catch (e: any) {
    await logError(userId, 'jira/статусы: отчёт в таблицу', e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
