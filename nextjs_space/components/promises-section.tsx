'use client';

import { Pagination, useServerPagination } from '@/components/pagination';

import { displayChannel } from '@/lib/channel-label';

import { useState, useEffect, useRef } from 'react';
import { SlackMarkdown } from '@/components/slack-markdown';
import { ExternalLink, Star, Check, RotateCcw, Loader2, AlertTriangle, Clock, Pencil, X, Sparkles, Trash2, BellOff } from 'lucide-react';
import { EditPromiseModal } from '@/components/edit-promise-modal';
import { SafeDate } from '@/components/safe-format';
import { toast } from 'sonner';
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
}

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
  const [picking, setPicking] = useState<string | null>(null); // карточка с раскрытым выбором срока при принятии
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
        setPromises(Array.isArray(d?.items) ? d.items : []);
        pg.setTotal(Number(d?.total) || 0);
      })
      .catch(() => setPromises([]))
      .finally(() => setLoading(false));
  };

  // Spinner only on the very first load; filter changes and background refreshes
  // (reloadToken) reload silently in-place so the scroll position is preserved.
  useEffect(() => { load(promises.length === 0); }, [status, search, channel, to, priorityOnly, overdueOnly, source, reloadToken, pg.skip, pg.take]);

  const toggleStatus = async (id: string, newStatus: string, rejectReason?: 'not_promise' | 'not_relevant', deadline?: string) => {
    setPicking(null);
    // Optimistic: remove item immediately so there's no scroll jump
    setPromises((prev) => prev.filter((p) => p.id !== id));
    const res = await fetch(`/api/promises/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(deadline ? { status: newStatus, rejectReason, deadline } : { status: newStatus, rejectReason }),
    });
    const d = await res.json().catch(() => ({}));
    const msg: Record<string, string> = {
      completed: d?.slackSynced ? 'Обещание закрыто (✅ в Slack)' : 'Обещание закрыто',
      active: status === 'suggested' ? 'Добавлено в активные' : 'Обещание открыто',
      rejected: rejectReason === 'not_promise' ? 'Отклонено: не обещание' : 'Отклонено: не актуально',
    };
    toast.success(msg[newStatus] ?? 'Обновлено');
    onStatusChange?.();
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

  const removePromise = async (id: string) => {
    // Optimistic: remove immediately (soft delete). Restore later from «Корзина». Never touches Slack.
    setPromises((prev) => prev.filter((p) => p.id !== id));
    try {
      await fetch(`/api/promises/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deleted: true }),
      });
      toast.success('Удалено. Вернуть можно во вкладке «Корзина».');
      onStatusChange?.();
    } catch {
      toast.error('Не удалось удалить');
    }
  };

  const isSuggested = status === 'suggested';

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
      {heading && <h2 className="px-1 pt-2 text-sm font-semibold text-muted-foreground">{heading} · {pg.total}</h2>}
      {promises.map((p) => (
        <div
          key={p.id}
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
                {isSuggested && (
                  <span className="flex items-center gap-0.5 text-xs font-semibold text-primary"><Sparkles className="h-3 w-3" />Предложение</span>
                )}
                {/* Источник вместо служебного id; пустые "кому" и канал не выводятся */}
                <span className={`rounded px-1.5 text-xs font-semibold ${SOURCE_CLASS[promiseSource(p)]}`}>{SOURCE_LABEL[promiseSource(p)]}</span>
                {isIncoming(p.id) && <span className="rounded bg-emerald-500/15 px-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">мне обещали</span>}
                {p?.toWhom?.trim() && <span className="text-xs text-muted-foreground">→ {p.toWhom}</span>}
                {p?.channel?.trim() && p.channel.trim() !== p?.toWhom?.trim() && <span className="text-xs text-muted-foreground">{displayChannel(p.channel)}</span>}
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
          {isSuggested && (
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
              {picking === p.id && (
                <div className="flex w-full flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-xs text-muted-foreground">Срок:</span>
                  <button onClick={() => toggleStatus(p.id, 'active', undefined, localDate(0))} className={suggestBtn}>Сегодня</button>
                  <button onClick={() => toggleStatus(p.id, 'active', undefined, localDate(1))} className={suggestBtn}>Завтра</button>
                  <button onClick={() => toggleStatus(p.id, 'active', undefined, endOfWeek())} className={suggestBtn}>Конец недели ({shortDate(endOfWeek())})</button>
                  <input
                    type="date"
                    min={localDate(0)}
                    onChange={(e) => { if (e.target.value) toggleStatus(p.id, 'active', undefined, e.target.value); }}
                    className="rounded-lg border border-input bg-background px-2 py-1.5 text-xs"
                    aria-label="Своя дата"
                  />
                  <button onClick={() => toggleStatus(p.id, 'active')} className={suggestBtn}>Без срока</button>
                </div>
              )}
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
        </div>
      ))}
      <Pagination {...pg.props} />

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
