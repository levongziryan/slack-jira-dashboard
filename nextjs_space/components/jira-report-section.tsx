'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Copy, ExternalLink, AlertCircle, Check, Paperclip, Loader2, FileSpreadsheet, ArrowRight } from 'lucide-react';
import { toast } from 'sonner';
import { copyText } from '@/lib/clipboard';
import { selfToI } from '@/lib/names';
import { Pagination, usePagination } from '@/components/pagination';
import { pendingJob, runJob, resumeJob, stopJob, type JobResult } from '@/lib/run-job';
import { useOwnerNames } from '@/lib/use-owner';
import { PromisesPeriodBlock } from '@/components/promises-period-block';
import type { Overview } from '@/lib/jira-report';

interface Artifact { id: string; title: string; url: string; kind: string; source: string; date: string; author: string; isNew: boolean }
interface Item {
  key: string; summary: string; jiraStatus: string; duedate: string | null;
  text: string; edited?: string; date: string; artifacts: Artifact[];
  slackLinks: { url: string; ok: boolean; reason?: string; messages: number }[];
  slackAccess: 'ok' | 'missing_scope' | 'no_token' | 'none';
  generatedAt: string; commentedAt?: string;
}
interface Issue { key: string; summary: string; status: string; done?: boolean; project: string }

const ALL_JOB = 'jira-statuses-all';
const DAYS_KEY = 'statuses-days';
// Снятые с отчёта задачи: ключ -> generatedAt статуса, с которого снята. После новой генерации статуса
// метка устаревает, и задача снова выбрана: по умолчанию в отчёт идут все сгенерированные.
const EXCLUDE_KEY = 'statuses-excluded';
const PERIODS = [3, 7, 14];
const DEFAULT_DAYS = 7;

const fmt = (iso: string) => (iso ? new Date(iso).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
// Текст на карточке: правка пользователя, если она есть, иначе текст модели.
const shown = (it: Item, owner: string[]) => it.edited ?? selfToI(it.text, owner);

// Служебные ответы модели вместо пустого поля не показываем.
const meaningful = (t?: string) => (t && !/^(нет активности|не указано|нет данных|без изменений)\.?$/i.test(t.trim()) ? t : '');

/** Одна вкладка вместо «Отчёта» и «Статусов»: обещания за период, обзор задач и статусы для таблицы. */
export function JiraReportSection({ search }: { search: string }) {
  const owner = useOwnerNames();
  const [issues, setIssues] = useState<Issue[]>([]);
  const [items, setItems] = useState<Record<string, Item>>({});
  const [baseUrl, setBaseUrl] = useState('');
  const [projects, setProjects] = useState<string[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [project, setProject] = useState(''); // показать один проект
  const [days, setDays] = useState<number>(DEFAULT_DAYS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState<{ done: number; total: number; stage?: string } | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [reporting, setReporting] = useState(false);
  const [confirmReport, setConfirmReport] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [excludedAt, setExcludedAt] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const r = await fetch(`/api/jira/statuses?days=${days}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Ошибка загрузки');
      setIssues(d.issues ?? []); setItems(d.items ?? {}); setBaseUrl(d.baseUrl ?? ''); setProjects(d.projects ?? []); setOverview(d.overview ?? null);
    } catch (e: any) { setError(e.message); }
    setLoading(false);
  }, [days]);
  const changeDays = (n: number) => { setDays(n); window.localStorage.setItem(DAYS_KEY, String(n)); };
  // Выбранный период хранится в браузере; читаем после монтирования, чтобы разметка сервера и браузера совпадала.
  useEffect(() => {
    const n = Number(window.localStorage.getItem(DAYS_KEY));
    if (PERIODS.includes(n) && n !== DEFAULT_DAYS) setDays(n);
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    try { setExcludedAt(JSON.parse(window.localStorage.getItem(EXCLUDE_KEY) || '{}') || {}); } catch {}
  }, []);

  const isExcluded = (key: string) => !!items[key] && excludedAt[key] === items[key].generatedAt;
  const saveExcluded = (next: Record<string, string>) => {
    setExcludedAt(next);
    window.localStorage.setItem(EXCLUDE_KEY, JSON.stringify(next));
  };
  const toggleInReport = (key: string) => {
    const it = items[key];
    if (!it) return;
    const next = { ...excludedAt };
    if (isExcluded(key)) delete next[key]; else next[key] = it.generatedAt;
    saveExcluded(next);
  };
  const setAllInReport = (on: boolean) =>
    saveExcluded(on ? {} : Object.fromEntries(issues.filter((i) => items[i.key]).map((i) => [i.key, items[i.key].generatedAt])));
  const withStatus = issues.filter((i) => items[i.key]);
  const excludedKeys = withStatus.filter((i) => isExcluded(i.key)).map((i) => i.key);
  const inReport = withStatus.length - excludedKeys.length;

  const setBusyKey = (k: string, on: boolean) => setBusy((s) => { const n = new Set(s); on ? n.add(k) : n.delete(k); return n; });

  const generateOne = useCallback(async (key: string) => {
    setBusyKey(key, true);
    setErrs((e) => { const n = { ...e }; delete n[key]; return n; });
    try {
      const r = await runJob(`jira-status:${key}`, '/api/jira/statuses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'generate', key, days }) });
      const d = r.data ?? {};
      if (!r.ok) throw new Error(d.error || 'Ошибка');
      setItems((m) => ({ ...m, [key]: d.item }));
      // обзор задачи пришёл тем же вызовом модели; в обзор другого периода он не попадает
      if (d.overview) setOverview((o) => (!o ? { days, generatedAt: new Date().toISOString(), fallback: false, items: { [key]: d.overview } }
        : o.days === days && !o.fallback ? { ...o, items: { ...o.items, [key]: d.overview } } : o));
      setEdits((e) => { const n = { ...e }; delete n[key]; return n; });
    } catch (e: any) { setErrs((m) => ({ ...m, [key]: e.message })); }
    setBusyKey(key, false);
  }, [days]);

  // Несохранённые правки (edits) пишутся на сервер после паузы в наборе, при уходе из поля и перед отчётом.
  // Запросы идут по очереди, чтобы старый текст не записался поверх нового.
  const editsRef = useRef(edits);
  const itemsRef = useRef(items);
  editsRef.current = edits;
  itemsRef.current = items;
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const saveEdits = useCallback((): Promise<void> => {
    const run = saving.current.then(async () => {
      for (const [key, text] of Object.entries(editsRef.current)) {
        const it = itemsRef.current[key];
        if (!it) continue;
        const r = await fetch('/api/jira/statuses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'edit', key, text, generatedAt: it.generatedAt }) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Ошибка');
        setItems((m) => (m[key]?.generatedAt === it.generatedAt ? { ...m, [key]: { ...m[key], edited: text } } : m));
        // Если за время запроса текст изменили ещё раз, новая правка остаётся в очереди.
        setEdits((e) => { if (e[key] !== text) return e; const n = { ...e }; delete n[key]; return n; });
      }
    });
    saving.current = run.catch(() => {});
    return run;
  }, []);
  const autoSave = useCallback(() => {
    saveEdits().catch((e: any) => toast.error(`Правка не сохранена: ${e.message}`, { id: 'status-edit' }));
  }, [saveEdits]);
  useEffect(() => {
    if (Object.keys(edits).length === 0) return;
    const t = setTimeout(autoSave, 800);
    return () => clearTimeout(t);
  }, [edits, autoSave]);

  // Все статусы генерирует сервер фоновой задачей: вкладку можно закрыть, прогресс вернётся при открытии.
  const finishAll = useCallback(async (r: JobResult) => {
    setProgress(null);
    const d = r.data ?? {};
    await load();
    if (!r.ok) { toast.error(d.error || 'Ошибка генерации статусов'); return; }
    const failed: { key: string; error: string }[] = d.failed ?? [];
    if (failed.length) setErrs(Object.fromEntries(failed.map((f) => [f.key, f.error])));
    if (d.overviewError) toast.error(`Обзор за период не обновлён: ${d.overviewError}`, { duration: 10000 });
    const base = `Статусы: ${d.done - failed.length} из ${d.total}${failed.length ? `, ошибок ${failed.length}` : ''}`;
    if (d.report?.error) toast.error(`${base}. Отчёт не заполнен: ${d.report.error}`, { duration: 10000 });
    else if (d.report) {
      toast.success(`${base}. Отчёт: вкладка ${d.report.tab}, строк ${d.report.rows}`);
      if (d.report.url) window.open(d.report.url, '_blank', 'noopener');
    } else (failed.length ? toast.warning : toast.success)(base);
  }, [load]);

  const onProgress = (p: any) => {
    if (p && typeof p.total === 'number') setProgress({ done: Number(p.done) || 0, total: p.total, stage: p.stage });
  };

  const generateAll = async (withReport: boolean) => {
    const edited = issues.filter((i) => edits[i.key] !== undefined || items[i.key]?.edited !== undefined).length;
    if (edited && !window.confirm(`Исправленных вручную статусов: ${edited}. Новая генерация заменит их текстом модели. Продолжить?${withReport ? ' Чтобы отправить в таблицу правки, нажмите «Отмена», затем «В таблицу».' : ''}`)) return;
    try { await saveEdits(); } catch (e: any) { toast.error(`Правка не сохранена: ${e.message}`); return; }
    setConfirmAll(false);
    setErrs({});
    setProgress({ done: 0, total: issues.length });
    const r = await runJob(ALL_JOB, '/api/jira/statuses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'all', report: withReport, days }),
    }, { onProgress });
    await finishAll(r);
  };

  // Задача, запущенная до перезагрузки страницы, продолжается: показываем её прогресс.
  useEffect(() => {
    let alive = true;
    if (pendingJob(ALL_JOB)) setProgress({ done: 0, total: 0 }); // кнопки неактивны до первого ответа
    resumeJob(ALL_JOB, { onProgress: (p) => alive && onProgress(p) }).then((r) => { if (r && alive) finishAll(r); });
    return () => { alive = false; };
  }, [finishAll]);

  const copy = async (it: Item) => {
    const text = `${it.date}: ${edits[it.key] ?? shown(it, owner)}`;
    (await copyText(text)) ? toast.success('Статус скопирован') : toast.error('Не удалось скопировать');
  };

  const fillReport = async () => {
    setReporting(true);
    try {
      await saveEdits(); // в таблицу уходит сохранённый текст
      const r = await runJob('jira-sheets-report', '/api/jira/statuses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'report', days, exclude: excludedKeys }) });
      const d = r.data ?? {};
      if (!r.ok) throw new Error(d.error || 'Ошибка');
      toast.success(`Отчёт: вкладка ${d.tab}, строк ${d.rows}`);
      if (d.url) window.open(d.url, '_blank', 'noopener');
    } catch (e: any) { toast.error(e.message); }
    setReporting(false); setConfirmReport(false);
  };

  // Проекты в порядке последних изменений; внутри проекта порядок Jira сохраняется.
  const groups = useMemo(() => {
    const count = new Map<string, number>();
    for (const i of issues) count.set(i.project, (count.get(i.project) ?? 0) + 1);
    return [...count];
  }, [issues]);
  const only = groups.some(([p]) => p === project) ? project : '';
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const order = new Map(groups.map(([p], n) => [p, n]));
    return issues
      .filter((i) => !only || i.project === only)
      .filter((i) => {
        const o = overview?.items[i.key];
        return !q || `${i.key} ${i.summary} ${i.status} ${o?.activity ?? ''} ${o?.nextAction ?? ''}`.toLowerCase().includes(q);
      })
      .sort((a, b) => order.get(a.project)! - order.get(b.project)!);
  }, [issues, search, only, groups, overview]);
  const pg = usePagination(filtered, `${search}|${only}`);

  const scopeIssue = Object.values(items).some((i) => i.slackAccess === 'missing_scope');
  const generating = progress !== null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <select value={days} onChange={(e) => changeDays(Number(e.target.value))} disabled={generating}
          title="Открытые задачи и все задачи, изменённые за период, в том числе закрытые"
          className="px-3 py-1.5 text-sm rounded-lg border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50">
          {PERIODS.map((n) => <option key={n} value={n}>Открытые и изменённые за {n} дн.</option>)}
        </select>
        <button onClick={() => generateAll(false)} disabled={generating || loading || issues.length === 0}
          className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
          {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          {generating
            ? (progress!.stage === 'report' ? 'Заполняю таблицу...' : `Генерация ${progress!.done}/${progress!.total}`)
            : 'Сгенерировать'}
        </button>
        {generating && <button onClick={() => stopJob(ALL_JOB)} className="text-sm text-muted-foreground underline">Остановить</button>}
        {!generating && (confirmAll ? (
          <>
            <button onClick={() => generateAll(true)} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground">
              <Check className="h-4 w-4" />Сгенерировать и создать вкладку
            </button>
            <button onClick={() => setConfirmAll(false)} className="text-sm text-muted-foreground underline">Отмена</button>
          </>
        ) : (
          <button onClick={() => { setConfirmAll(true); setConfirmReport(false); }} disabled={loading || issues.length === 0}
            className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
            title="Сгенерировать обзор и статусы по всем задачам и сразу создать вкладку в Google-таблице">
            <FileSpreadsheet className="h-4 w-4" />Сгенерировать и в таблицу
          </button>
        ))}
        {confirmReport ? (
          <>
            <button onClick={fillReport} disabled={reporting} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50">
              {reporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Создать вкладку в таблице
            </button>
            <button onClick={() => setConfirmReport(false)} className="text-sm text-muted-foreground underline">Отмена</button>
          </>
        ) : (
          <button onClick={() => { setConfirmReport(true); setConfirmAll(false); }} disabled={generating || inReport === 0} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm disabled:opacity-50">
            <FileSpreadsheet className="h-4 w-4" />В таблицу
          </button>
        )}
        {withStatus.length > 0 && (
          <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            В таблицу: {inReport} из {withStatus.length}
            {excludedKeys.length > 0
              ? <button onClick={() => setAllInReport(true)} disabled={generating} className="underline disabled:opacity-50">выбрать все</button>
              : <button onClick={() => setAllInReport(false)} disabled={generating} className="underline disabled:opacity-50">снять все</button>}
          </span>
        )}
        <p className="text-sm text-muted-foreground">
          Мои задачи {projects.length ? projects.join(', ') : 'во всех проектах'}: {issues.length}
          {issues.some((i) => i.done) ? `, из них закрытых ${issues.filter((i) => i.done).length}` : ''}
        </p>
      </div>

      {!loading && <PromisesPeriodBlock days={days} />}

      {groups.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {[['', issues.length] as [string, number], ...groups].map(([p, n]) => (
            <button key={p} onClick={() => setProject(p)} aria-pressed={only === p}
              className={`rounded-full border px-2.5 py-1 text-xs transition ${only === p ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background hover:bg-muted'}`}>
              {p || 'Все проекты'} ({n})
            </button>
          ))}
        </div>
      )}

      {overview && (
        <p className="text-xs text-muted-foreground">
          «Что было» и «дальше»: за {overview.days} дн., от {fmt(overview.generatedAt)}
          {overview.days !== days ? '. Период выбран другой, обновится после генерации' : ''}
          {overview.fallback ? '. Модель не ответила, показаны последние комментарии' : ''}
        </p>
      )}

      {scopeIssue && (
        <div className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <p>Ссылки Slack в задачах не прочитаны: у токена нет прав на чтение истории (channels:history, groups:history, im:history, mpim:history). Статусы собраны только по данным Jira.</p>
        </div>
      )}

      {error && <p className="text-sm text-destructive">{error}</p>}
      {loading && <p className="text-sm text-muted-foreground">Загрузка...</p>}
      {!loading && !error && filtered.length === 0 && <p className="text-sm text-muted-foreground">Нет открытых задач и задач, изменённых за {days} дн.</p>}

      {pg.visible.map((iss, n) => {
        const it = items[iss.key];
        const isBusy = busy.has(iss.key);
        const off = isExcluded(iss.key);
        const o = overview?.items[iss.key];
        const activity = meaningful(o?.activity);
        const nextAction = meaningful(o?.nextAction);
        return (
          <div key={iss.key} className="space-y-4">
          {groups.length > 1 && iss.project !== pg.visible[n - 1]?.project && (
            <h2 className="px-1 pt-2 text-sm font-semibold text-muted-foreground">{iss.project}</h2>
          )}
          <div className={`rounded-xl border bg-card p-4 space-y-3 transition ${off ? 'opacity-60' : ''}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex min-w-0 items-start gap-3">
              {it && (
                <input type="checkbox" checked={!off} onChange={() => toggleInReport(iss.key)} disabled={generating}
                  title={off ? 'Не попадёт в таблицу. Отметить, чтобы добавить' : 'Попадёт в таблицу. Снять, чтобы исключить'}
                  aria-label={`Задача ${iss.key} в таблице`}
                  className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-primary disabled:cursor-default" />
              )}
              <div className="min-w-0">
                <a href={`${baseUrl}/browse/${iss.key}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium hover:underline">
                  {iss.key}<ExternalLink className="h-3 w-3" />
                </a>
                <p className="text-sm">{it?.summary || iss.summary}</p>
                <p className="text-xs text-muted-foreground">{iss.done ? `${iss.status} (закрыта)` : iss.status}{meaningful(o?.statusChange) ? ` · ${o!.statusChange}` : ''}{it?.duedate ? ` · срок ${fmt(it.duedate)}` : ''}{off ? ' · не в таблице' : ''}</p>
              </div>
              </div>
              <button onClick={() => generateOne(iss.key)} disabled={isBusy || generating}
                className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs disabled:opacity-50">
                {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                {it ? 'Обновить статус' : 'Статус'}
              </button>
            </div>

            {errs[iss.key] && <p className="text-xs text-destructive">{errs[iss.key]}</p>}

            {activity && (
              <div>
                <div className="mb-1 flex items-center gap-1 text-xs text-muted-foreground">Что было
                  <button onClick={async () => ((await copyText(selfToI(activity, owner))) ? toast.success('Скопировано') : toast.error('Не удалось скопировать'))}
                    title="Копировать «Что было»" aria-label={`Копировать «Что было» ${iss.key}`} className="rounded-md p-1 transition hover:bg-muted hover:text-foreground"><Copy className="h-3 w-3" /></button>
                </div>
                <p className="text-sm">{activity}</p>
              </div>
            )}
            {nextAction && <p className="flex items-start gap-1.5 text-sm text-blue-600 dark:text-blue-400"><ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>Дальше: {nextAction}</span></p>}

            {it && (
              <>
                <div>
                  <p className="text-xs text-muted-foreground mb-1">Для таблицы, от {it.date}{edits[iss.key] !== undefined ? ' · сохраняю правку' : it.edited !== undefined ? ' · исправлен' : ''}</p>
                  <textarea
                    value={edits[iss.key] ?? shown(it, owner)}
                    onChange={(e) => setEdits((m) => ({ ...m, [iss.key]: e.target.value }))}
                    onBlur={() => { if (edits[iss.key] !== undefined) autoSave(); }}
                    readOnly={isBusy || generating || reporting}
                    maxLength={10000}
                    rows={3}
                    className="w-full resize-y rounded-md border bg-background p-2 text-sm"
                  />
                </div>

                {it.artifacts.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">Артефакты</p>
                    {it.artifacts.map((a) => (
                      <div key={a.id} className="flex items-center gap-2 text-xs">
                        <Paperclip className="h-3 w-3 shrink-0" />
                        {a.url ? <a href={a.url} target="_blank" rel="noreferrer" className="truncate hover:underline">{a.title}</a> : <span className="truncate">{a.title}</span>}
                        <span className="shrink-0 text-muted-foreground">{a.kind}, {a.source}, {fmt(a.date)}</span>
                        {a.isNew && <span className="shrink-0 rounded bg-primary/15 px-1.5 text-primary">новое</span>}
                      </div>
                    ))}
                  </div>
                )}

                {it.slackLinks.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Ссылок Slack: {it.slackLinks.length}, прочитано: {it.slackLinks.filter((l) => l.ok).length}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button onClick={() => copy(it)} className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs">
                    <Copy className="h-3.5 w-3.5" />Копировать
                  </button>
                  {it.commentedAt && <span className="text-xs text-muted-foreground">добавлен в Jira {fmt(it.commentedAt)}</span>}
                </div>
              </>
            )}
          </div>
          </div>
        );
      })}

      {!loading && <Pagination {...pg.props} />}
    </div>
  );
}
