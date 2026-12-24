'use client';

import { Pagination, useServerPagination } from '@/components/pagination';

import { displayChannel } from '@/lib/channel-label';

import { useState, useEffect, useRef } from 'react';
import { SlackMarkdown } from '@/components/slack-markdown';
import { ExternalLink, Star, Check, RotateCcw, Loader2, AlertTriangle, Clock, Pencil, X, Sparkles, Trash2, BellOff, CalendarClock, Bug } from 'lucide-react';
import { JiraIssueModal } from '@/components/jira-issue-modal';
import { EditPromiseModal } from '@/components/edit-promise-modal';
import { SafeDate } from '@/components/safe-format';
import { toast } from 'sonner';
import { SwipeCard } from '@/components/swipe-card';
import { isIncoming, promiseSource, SOURCE_CLASS, SOURCE_LABEL } from '@/lib/promise-source';

interface PromiseRow {
  id: string;
  datetime: string;
  channel: string;
  channelId: string;
  author: string;
  toWhom: string;
  action: string;
  condition: string;
  deadline: string;
  status: string;
  sourceText: string;
  why?: string;
  permalink: string;
  priority: boolean;
  note: string;
  jiraKey?: string;
  ask?: boolean; // мой вопрос или просьба: жду ответа
}

type Issue = { key: string; summary: string; status: string; done: boolean; url: string };

// Дата YYYY-MM-DD по местному времени браузера, со сдвигом в днях.
function localDate(addDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + addDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Ближайшая пятница; в пятницу это сегодня, в выходные следующая пятница.
function endOfWeek(): string {
  const day = new Date().getDay(); // 0 воскресенье ... 6 суббота
  return localDate((5 - day + 7) % 7);
}

const shortDate = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

// Что изменить в записи: одно и то же для карточки, массового действия и отмены.
type Patch = { status?: string; rejectReason?: string; deadline?: string; deleted?: boolean };

const suggestBtn = 'flex items-center gap-1 rounded-lg border border-input bg-background px-2.5 py-2 text-xs transition hover:bg-muted sm:py-1.5';

interface Props {
  status: string;
  search: string;
  channel: string;
  to: string;
  priorityOnly: boolean;
  overdueOnly?: boolean;
  heading?: string;
  onCount?: (n: number) => void;
  onStatusChange: () => void;
  reloadToken?: number;
}

export function PromisesSection({ status, search, channel, to, priorityOnly, overdueOnly = false, heading, onCount, onStatusChange, reloadToken }: Props) {
  const [promises, setPromises] = useState<PromiseRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<PromiseRow | null>(null);
  const [source, setSource] = useState('');
  const [muting, setMuting] = useState<string | null>(null); // карточка с раскрытым выбором "Не предлагать"
  const [picking, setPicking] = useState<string | null>(null); // карточка с раскрытым выбором срока
  const [rejecting, setRejecting] = useState<string | null>(null); // карточка с выбором причины после свайпа
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkPicking, setBulkPicking] = useState(false);
  const [busy, setBusy] = useState(false); // идёт массовое действие
  const inflight = useRef<Set<string>>(new Set()); // скрыты сразу, запрос ещё идёт: перезагрузка списка их не возвращает
  const [jira, setJira] = useState<{ available: boolean; links: Record<string, Issue> }>({ available: false, links: {} });
  const [creating, setCreating] = useState<PromiseRow | null>(null); // обещание, из которого создаётся задача
  const seq = useRef(0);
  const pg = useServerPagination(`${status}|${search}|${channel}|${to}|${priorityOnly}|${overdueOnly}|${source}`);

  const load = (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    const mySeq = ++seq.current;
    const params = new URLSearchParams({ status });
    if (search) params.set('q', search);
    if (channel) params.set('channel', channel);
    if (to) params.set('to', to);
    if (priorityOnly) params.set('priority', 'true');
    if (overdueOnly) params.set('overdue', 'true');
    if (source) params.set('source', source);
    params.set('offset', String(pg.skip));
    params.set('limit', String(pg.take));
    fetch(`/api/promises?${params.toString()}`)
      .then((r) => r.json())
      .then((d: any) => {
        if (mySeq !== seq.current) return;
        setPromises(Array.isArray(d?.items) ? d.items.filter((x: any) => !inflight.current.has(x.id)) : []);
        pg.setTotal(Number(d?.total) || 0);
      })
      .catch(() => setPromises([]))
      .finally(() => setLoading(false));
  };

  // Spinner only on the very first load; filter changes and background refreshes
  // (reloadToken) reload silently in-place so the scroll position is preserved.
  useEffect(() => { load(promises.length === 0); }, [status, search, channel, to, priorityOnly, overdueOnly, source, reloadToken, pg.skip, pg.take]);

  // Задачи Jira показанных обещаний. Приходят после списка: медленная или недоступная Jira его не держит.
  const shownIds = promises.map((p) => `${p.id}:${p.jiraKey ?? ''}`).join(',');
  useEffect(() => {
    if (!promises.length) return;
    let alive = true;
    fetch(`/api/jira/links?ids=${encodeURIComponent(promises.map((p) => p.id).join(','))}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && d?.links) setJira(d); })
      .catch(() => {});
    return () => { alive = false; };
  }, [shownIds, reloadToken]);

  // Отмечать можно только то, что видно: смена фильтра или состояния снимает отметки.
  useEffect(() => { setSelected(new Set()); setBulkPicking(false); }, [status, search, channel, to, priorityOnly, overdueOnly, source]);
  const chosen = promises.filter((p) => selected.has(p.id));
  const toggleSelected = (id: string) =>
    setSelected((prev) => { const next = new Set(prev); if (!next.delete(id)) next.add(id); return next; });

  const sendBulk = async (items: ({ id: string } & Patch)[]) => {
    const res = await fetch('/api/promises/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d?.error ?? 'Не удалось сохранить');
    return d as { done: string[]; failed: string[]; slackFailed: number };
  };

  // Меняет записи и предлагает отмену: прежние статус и срок возвращаются тем же запросом.
  const change = async (rows: PromiseRow[], patchOf: (p: PromiseRow) => Patch, message: string, bulk = false) => {
    if (rows.length === 0 || (bulk && busy)) return;
    setPicking(null); setRejecting(null); setBulkPicking(false);
    if (bulk) setBusy(true);
    const ids = new Set(rows.map((p) => p.id));
    const leaves = rows.some((p) => { const c = patchOf(p); return c.deleted || (c.status && c.status !== status); });
    if (leaves) { // сразу, чтобы список не прыгал
      ids.forEach((id) => inflight.current.add(id));
      setPromises((prev) => prev.filter((p) => !ids.has(p.id)));
    }
    try {
      const d = await sendBulk(rows.map((p) => ({ id: p.id, ...patchOf(p) })));
      const back = rows.filter((p) => d.done.includes(p.id)).map((p) => ({ id: p.id, status, deleted: false, ...(patchOf(p).deadline === undefined ? {} : { deadline: p.deadline }) }));
      const undo = async () => {
        try {
          const u = await sendBulk(back);
          if (u.failed.length) toast.error(`Не удалось вернуть: ${u.failed.length}`);
          else toast.success('Отменено');
        } catch (e: any) { toast.error(e?.message ?? 'Ошибка сети'); }
        onStatusChange?.();
      };
      const note = d.slackFailed ? ` В Slack ✅ не обновлён: ${d.slackFailed}.` : '';
      if (d.failed.length) toast.error(`Не удалось изменить: ${d.failed.length}. Остальные сохранены.`);
      if (back.length) toast.success(message + note, { duration: 8000, action: { label: 'Отменить', onClick: undo } });
      if (bulk) setSelected(new Set());
    } catch (e: any) {
      toast.error(e?.message ?? 'Ошибка сети');
    } finally {
      ids.forEach((id) => inflight.current.delete(id));
      if (bulk) setBusy(false);
      load();
      onStatusChange?.();
    }
  };

  const toggleStatus = (id: string, newStatus: string, rejectReason?: 'not_promise' | 'not_relevant', deadline?: string) => {
    const message: Record<string, string> = {
      completed: 'Обещание закрыто',
      active: promises.find((p) => p.id === id)?.ask ? 'Добавлено в «Жду»' : status === 'suggested' ? 'Добавлено в активные' : 'Обещание открыто',
      rejected: rejectReason === 'not_promise' ? 'Отклонено: не обещание' : 'Отклонено: не актуально',
    };
    change(promises.filter((p) => p.id === id), () => ({ status: newStatus, rejectReason, ...(deadline ? { deadline } : {}) }), message[newStatus] ?? 'Обновлено');
  };

  // Срок: у предложения вместе с принятием, у активного обещания это перенос.
  const pickDeadline = (p: PromiseRow, deadline: string) => {
    if (status === 'suggested') toggleStatus(p.id, 'active', undefined, deadline || undefined);
    else change([p], () => ({ deadline }), deadline ? `Срок перенесён на ${shortDate(deadline)}` : 'Срок убран');
  };

  // Правило "не предлагать": отклоняет это и остальные ждущие предложения из канала или от человека.
  const mute = async (p: PromiseRow, type: 'channel' | 'author') => {
    setMuting(null);
    try {
      const res = await fetch('/api/suggest-rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ promiseId: p.id, type }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { toast.error(d?.error ?? 'Не удалось создать правило'); return; }
      toast.success(`Больше не предлагаем: ${d?.rule?.label}. Отклонено предложений: ${d?.rejected ?? 0}. Отменить: Настройки, «Не предлагать».`, { duration: 8000 });
      load();
      onStatusChange?.();
    } catch {
      toast.error('Ошибка сети');
    }
  };

  const removePromise = (id: string) =>
    change(promises.filter((p) => p.id === id), () => ({ deleted: true }), 'Удалено. Вернуть можно и во вкладке «Корзина».');

  const isSuggested = status === 'suggested';
  const selectable = isSuggested || status === 'active';

  // Кнопки выбора срока: одни и те же в карточке и в массовом принятии.
  const deadlineButtons = (pick: (deadline: string) => void) => (
    <div className="flex w-full flex-wrap items-center gap-1.5 pt-1">
      <span className="text-xs text-muted-foreground">Срок:</span>
      <button onClick={() => pick(localDate(0))} className={suggestBtn}>Сегодня</button>
      <button onClick={() => pick(localDate(1))} className={suggestBtn}>Завтра</button>
      <button onClick={() => pick(endOfWeek())} className={suggestBtn}>Конец недели ({shortDate(endOfWeek())})</button>
      <input
        type="date"
        min={localDate(0)}
        onChange={(e) => { if (e.target.value) pick(e.target.value); }}
        className="rounded-lg border border-input bg-background px-2 py-1.5 text-xs"
        aria-label="Своя дата"
      />
      <button onClick={() => pick('')} className={suggestBtn}>Без срока</button>
    </div>
  );

  const getDeadlineBadge = (deadline: string) => {
    if (!deadline) return null;
    const today = localDate(0); // местная дата, как у кнопок выбора срока
    if (deadline < today) return <span className="overdue-badge flex items-center gap-0.5"><AlertTriangle className="h-2.5 w-2.5" />Просрочено</span>;
    if (deadline === today) return <span className="due-today-badge flex items-center gap-0.5"><Clock className="h-2.5 w-2.5" />Сегодня</span>;
    return <span className="text-xs text-muted-foreground">до {deadline}</span>;
  };

  const sourceChips = !heading && (
    <div className="flex flex-wrap gap-1.5 pb-1">
      {([['', 'Все'], ['manual', 'Вручную'], ['slack', 'Slack'], ['jira', 'Jira'], ['telegram', 'Telegram'], ['incoming', 'Мне обещали']] as const).map(([k, label]) => (
        <button key={k} onClick={() => setSource(k)}
          className={`px-2.5 py-1 text-xs rounded-full border transition ${source === k ? 'bg-primary text-primary-foreground border-primary' : 'border-input bg-background hover:bg-muted'}`}>
          {label}
        </button>
      ))}
    </div>
  );

  useEffect(() => { if (!loading) onCount?.(pg.total); }, [loading, pg.total]);

  if (loading && heading) return null;
  if (loading) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if ((promises?.length ?? 0) === 0 && pg.total > 0) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if ((promises?.length ?? 0) === 0 && heading) return null;
  if ((promises?.length ?? 0) === 0) return <div className="space-y-2">{sourceChips}<p className="text-center py-12 text-muted-foreground">{source ? 'Нет обещаний из выбранного источника' : isSuggested ? 'Нет новых предложений. Нажмите «Обновить» (Slack и Jira).' : 'Нет обещаний'}</p></div>;

  return (
    <div className="space-y-2">
      {sourceChips}
      {selectable && !heading && (
        <label className="flex w-fit items-center gap-2 px-1 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={chosen.length === promises.length}
            onChange={() => setSelected(chosen.length === promises.length ? new Set() : new Set(promises.map((p) => p.id)))}
            className="h-5 w-5 rounded-sm border-input sm:h-4 sm:w-4"
          />
          Выбрать все показанные ({promises.length})
        </label>
      )}
      {heading && <h2 className="px-1 pt-2 text-sm font-semibold text-muted-foreground">{heading} · {pg.total}</h2>}
      {promises.map((p) => (
        <SwipeCard
          key={p.id}
          disabled={!selectable || busy}
          right={isSuggested
            ? { label: 'Принять', className: 'bg-green-600', run: () => (p.deadline ? toggleStatus(p.id, 'active') : setPicking(p.id)) }
            : { label: 'Выполнено', className: 'bg-green-600', run: () => toggleStatus(p.id, 'completed') }}
          left={isSuggested
            ? { label: 'Отклонить', className: 'bg-red-600', run: () => setRejecting(p.id) }
            : { label: 'Отложить', className: 'bg-amber-600', run: () => setPicking(p.id) }}
        >
        <div
          className={`p-3 rounded-lg border transition hover:shadow-sm ${
            isSuggested
              ? 'border-dashed border-primary/40 bg-primary/5'
              : p.priority
                ? 'border-amber-300 bg-amber-50/50 dark:border-amber-700 dark:bg-amber-900/10'
                : 'border-border bg-card'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                {selectable && !heading && (
                  <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggleSelected(p.id)} aria-label={`Выбрать: ${p.action}`} className="h-5 w-5 rounded-sm border-input sm:h-4 sm:w-4" />
                )}
                {isSuggested && (
                  <span className="flex items-center gap-0.5 text-xs font-semibold text-primary"><Sparkles className="h-3 w-3" />Предложение</span>
                )}
                {/* Источник вместо служебного id; пустые "кому" и канал не выводятся */}
                <span className={`rounded px-1.5 text-xs font-semibold ${SOURCE_CLASS[promiseSource(p)]}`}>{SOURCE_LABEL[promiseSource(p)]}</span>
                {isIncoming(p.id) && <span className="rounded bg-emerald-500/15 px-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">мне обещали</span>}
                {p.ask && <span className="rounded bg-emerald-500/15 px-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">жду ответа</span>}
                {p?.toWhom?.trim() && <span className="text-xs text-muted-foreground">→ {p.toWhom}</span>}
                {p?.channel?.trim() && p.channel.trim() !== p?.toWhom?.trim() && <span className="text-xs text-muted-foreground">{displayChannel(p.channel)}</span>}
                {jira.links[p.id] && (
                  <a href={jira.links[p.id].url} target="_blank" rel="noopener noreferrer" title={jira.links[p.id].summary}
                    className={`rounded px-1.5 text-xs font-medium hover:underline ${jira.links[p.id].done ? 'bg-green-500/15 text-green-700 dark:text-green-400' : 'bg-blue-500/15 text-blue-700 dark:text-blue-400'}`}>
                    {p.id.startsWith('J') ? '' : `${p.jiraKey || jira.links[p.id].key} · `}{jira.links[p.id].status}
                  </a>
                )}
                {p.priority && (
                  <span className="priority-badge flex items-center gap-0.5">
                    <Star className="h-2.5 w-2.5" />Приоритет
                  </span>
                )}
                {(status === 'active' || isSuggested) && getDeadlineBadge(p?.deadline ?? '')}
              </div>
              <p className="text-sm font-medium text-foreground mb-1">{p?.action ?? ''}</p>
              {p?.condition && (
                <p className="text-xs text-muted-foreground mb-1">Условие: {p.condition}</p>
              )}
              {isSuggested && p?.why && <p className="text-xs text-muted-foreground mb-1">Почему: {p.why}</p>}
              {p?.sourceText && (
                <details className="mt-1">
                  <summary className="text-xs text-muted-foreground cursor-pointer hover:text-foreground">Исходное сообщение</summary>
                  <div className="mt-1 text-xs text-muted-foreground bg-muted/50 rounded-sm p-2">
                    <SlackMarkdown text={p.sourceText} />
                  </div>
                </details>
              )}
              {p?.note && <p className="text-xs text-muted-foreground mt-1 italic">{p.note}</p>}
              <p className="text-xs text-muted-foreground mt-1">
                <SafeDate date={p?.datetime} options={{ dateStyle: 'medium', timeStyle: 'short' }} localize />
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0 self-end sm:self-auto">
              <button
                onClick={() => setEditing(p)}
                className="p-2.5 sm:p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition"
                title="Редактировать"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              {!isSuggested && (
                <button
                  onClick={() => toggleStatus(p.id, status === 'active' ? 'completed' : 'active')}
                  className={`p-2.5 sm:p-1.5 rounded-lg transition ${
                    status === 'active'
                      ? 'hover:bg-green-100 text-green-600 dark:hover:bg-green-900/30'
                      : 'hover:bg-muted text-muted-foreground'
                  }`}
                  title={status === 'active' ? 'Завершить' : 'Вернуть'}
                >
                  {status === 'active' ? <Check className="h-4 w-4" /> : <RotateCcw className="h-4 w-4" />}
                </button>
              )}
              {status === 'active' && (
                <button
                  onClick={() => setPicking(picking === p.id ? null : p.id)}
                  aria-expanded={picking === p.id}
                  className="p-2.5 sm:p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition"
                  title="Перенести срок"
                >
                  <CalendarClock className="h-4 w-4" />
                </button>
              )}
              {status === 'active' && jira.available && !jira.links[p.id] && !p.jiraKey && !isIncoming(p.id) && !p.ask && (
                <button
                  onClick={() => setCreating(p)}
                  className="p-2.5 sm:p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition"
                  title="Создать задачу Jira"
                >
                  <Bug className="h-4 w-4" />
                </button>
              )}
              {status === 'active' && (
                <button
                  onClick={() => removePromise(p.id)}
                  className="p-2.5 sm:p-1.5 rounded-lg transition hover:bg-red-100 text-muted-foreground hover:text-red-600 dark:hover:bg-red-900/30"
                  title="Удалить (операционка) — можно вернуть из Корзины"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
              <a
                href={p?.permalink || undefined}
                target="_blank"
                rel="noopener noreferrer"
                className="p-2.5 sm:p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition"
                title="Открыть в Slack"
              >
                <ExternalLink className="h-4 w-4" />
              </a>
            </div>
          </div>
          {isSuggested && rejecting === p.id && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground">Почему отклонить:</span>
              <button onClick={() => toggleStatus(p.id, 'rejected', 'not_promise')} className={`${suggestBtn} text-red-600`}>Не обещание</button>
              <button onClick={() => toggleStatus(p.id, 'rejected', 'not_relevant')} className={suggestBtn}>Не актуально</button>
              <button onClick={() => setRejecting(null)} className={suggestBtn}>Отмена</button>
            </div>
          )}
          {isSuggested && rejecting !== p.id && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button
                onClick={() => (p.deadline ? toggleStatus(p.id, 'active') : setPicking(picking === p.id ? null : p.id))}
                aria-expanded={p.deadline ? undefined : picking === p.id}
                className={`${suggestBtn} text-green-600`}
                title={p.deadline ? 'Перенести в активные' : 'Перенести в активные и выбрать срок'}
              >
                <Check className="h-3.5 w-3.5" />Принять{p.deadline ? '' : '...'}
              </button>
              <button
                onClick={() => toggleStatus(p.id, 'completed')}
                className={suggestBtn}
                title={promiseSource(p) === 'slack' ? 'Обещание уже выполнено: перенести в выполненные и поставить ✅ на сообщение в Slack' : 'Обещание уже выполнено: перенести в выполненные'}
              >
                <Check className="h-3.5 w-3.5" />Уже сделано
              </button>
              <button onClick={() => toggleStatus(p.id, 'rejected', 'not_promise')} className={`${suggestBtn} text-red-600`} title="Модель ошиблась: в сообщении нет обещания">
                <X className="h-3.5 w-3.5" />Не обещание
              </button>
              <button onClick={() => toggleStatus(p.id, 'rejected', 'not_relevant')} className={suggestBtn} title="Обещание есть, но отслеживать его не нужно">
                Не актуально
              </button>
              <button onClick={() => setMuting(muting === p.id ? null : p.id)} aria-expanded={muting === p.id} className={suggestBtn}>
                <BellOff className="h-3.5 w-3.5" />Не предлагать...
              </button>
              {picking === p.id && deadlineButtons((d) => pickDeadline(p, d))}
              {muting === p.id && (
                <div className="flex w-full flex-wrap gap-1.5 pt-1">
                  {p.channelId && (
                    <button onClick={() => mute(p, 'channel')} className={suggestBtn}>
                      {promiseSource(p) === 'jira' ? `Из проекта ${p.channelId}` : `Из ${promiseSource(p) === 'telegram' ? p.channel : displayChannel(p.channel)}`}
                    </button>
                  )}
                  {isIncoming(p.id) && p.author && (
                    <button onClick={() => mute(p, 'author')} className={suggestBtn}>От человека: {p.author}</button>
                  )}
                </div>
              )}
            </div>
          )}
          {status === 'active' && jira.links[p.id]?.done && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-green-500/10 px-3 py-2 text-xs text-foreground">
              <span>Задача {jira.links[p.id].key} закрыта в Jira.</span>
              <button onClick={() => toggleStatus(p.id, 'completed')} className={`${suggestBtn} text-green-600`}><Check className="h-3.5 w-3.5" />Закрыть обещание</button>
            </div>
          )}
          {status === 'active' && picking === p.id && <div className="mt-2">{deadlineButtons((d) => pickDeadline(p, d))}</div>}
        </div>
        </SwipeCard>
      ))}
      {chosen.length > 0 && (
        <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-popover p-3 shadow-lg sm:bottom-4">
          <span className="mr-1 text-sm font-medium">Выбрано: {chosen.length}</span>
          {isSuggested ? (<>
            <button disabled={busy} onClick={() => setBulkPicking(!bulkPicking)} aria-expanded={bulkPicking} className={`${suggestBtn} text-green-600`}><Check className="h-3.5 w-3.5" />Принять...</button>
            <button disabled={busy} onClick={() => change(chosen, () => ({ status: 'completed' }), `Закрыто: ${chosen.length}`, true)} className={suggestBtn}>Уже сделано</button>
            <button disabled={busy} onClick={() => change(chosen, () => ({ status: 'rejected', rejectReason: 'not_promise' }), `Отклонено, не обещание: ${chosen.length}`, true)} className={`${suggestBtn} text-red-600`}>Не обещание</button>
            <button disabled={busy} onClick={() => change(chosen, () => ({ status: 'rejected', rejectReason: 'not_relevant' }), `Отклонено, не актуально: ${chosen.length}`, true)} className={suggestBtn}>Не актуально</button>
          </>) : (<>
            <button disabled={busy} onClick={() => change(chosen, () => ({ status: 'completed' }), `Закрыто: ${chosen.length}`, true)} className={`${suggestBtn} text-green-600`}><Check className="h-3.5 w-3.5" />Завершить</button>
            <button disabled={busy} onClick={() => setBulkPicking(!bulkPicking)} aria-expanded={bulkPicking} className={suggestBtn}><CalendarClock className="h-3.5 w-3.5" />Перенести...</button>
            <button disabled={busy} onClick={() => change(chosen, () => ({ deleted: true }), `В корзине: ${chosen.length}`, true)} className={`${suggestBtn} text-red-600`}>Удалить</button>
          </>)}
          <button onClick={() => setSelected(new Set())} className={suggestBtn}>Снять выбор</button>
          {bulkPicking && deadlineButtons((d) => (isSuggested
            // свой срок из сообщения важнее общего
            ? change(chosen, (p) => ({ status: 'active', ...(p.deadline || !d ? {} : { deadline: d }) }), `Добавлено в активные: ${chosen.length}`, true)
            : change(chosen, () => ({ deadline: d }), d ? `Срок перенесён на ${shortDate(d)}: ${chosen.length}` : `Срок убран: ${chosen.length}`, true)))}
          {bulkPicking && isSuggested && chosen.some((p) => p.deadline) && <p className="w-full text-xs text-muted-foreground">У кого срок уже указан, он останется прежним.</p>}
        </div>
      )}
      <Pagination {...pg.props} />

      {creating && (
        <JiraIssueModal
          promise={creating}
          onClose={() => setCreating(null)}
          onCreated={() => { setCreating(null); load(); }}
        />
      )}
      {editing && (
        <EditPromiseModal
          promise={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); onStatusChange?.(); }}
        />
      )}
    </div>
  );
}
