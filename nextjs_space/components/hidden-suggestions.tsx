'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ExternalLink, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Pagination, useServerPagination } from '@/components/pagination';
import { SafeDate } from '@/components/safe-format';
import { SlackMarkdown } from '@/components/slack-markdown';
import { displayChannel } from '@/lib/channel-label';
import { promiseSource, SOURCE_CLASS, SOURCE_LABEL } from '@/lib/promise-source';
import { HIDDEN_DAYS, HIDDEN_STATUSES, hiddenReason } from '@/lib/questions';
import { setPromiseStatus } from '@/lib/set-promise-status';

type Row = { id: string; status: string; ask?: boolean; action: string; toWhom: string; channel: string; datetime: string; sourceText: string; permalink: string };
interface Props { search: string; channel: string; to: string; reloadToken?: number; onChange?: () => void }

/** Предложения, которые дашборд придержал или счёл решёнными (lib/questions.ts). Ошибочно скрытое можно вернуть. */
export function HiddenSuggestions({ search, channel, to, reloadToken, onChange }: Props) {
  const [rows, setRows] = useState<Row[]>([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const seq = useRef(0);
  const pg = useServerPagination(`${search}|${channel}|${to}`);

  useEffect(() => {
    const mySeq = ++seq.current;
    const params = new URLSearchParams({ status: 'hidden', offset: String(pg.skip), limit: String(pg.take) });
    if (search) params.set('q', search);
    if (channel) params.set('channel', channel);
    if (to) params.set('to', to);
    fetch(`/api/promises?${params}`)
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d?.error); return d; })
      .then((d) => { if (mySeq === seq.current) { setRows(d.items ?? []); pg.setTotal(Number(d.total) || 0); setError(''); } })
      .catch((e) => { if (mySeq === seq.current) setError(e?.message || 'ошибка сети'); });
  }, [search, channel, to, reloadToken, pg.skip, pg.take]);

  const restore = async (p: Row) => {
    setRows((prev) => prev.filter((x) => x.id !== p.id)); // сразу, чтобы не нажать дважды
    try {
      await setPromiseStatus(p.id, 'suggested');
      const undo = () => setPromiseStatus(p.id, 'hidden')
        .then((d) => (HIDDEN_STATUSES.includes(d.status) ? toast.success('Отменено') : toast.info('Предложение уже разобрано')), (e) => toast.error(e?.message ?? 'Ошибка сети'))
        .finally(() => onChange?.());
      toast.success('Возвращено в предложения', { duration: 8000, action: { label: 'Отменить', onClick: undo } });
    } catch (e: any) { toast.error(e?.message ?? 'Ошибка сети'); }
    onChange?.();
  };

  if (error) return <p className="mt-6 text-center text-xs text-destructive">Скрытое не загрузилось: {error}</p>;
  if (pg.total === 0) return null;

  return (
    <section className="mt-6 border-t border-border pt-3">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-1.5 rounded-lg px-1 py-2 text-left text-sm font-medium text-muted-foreground transition hover:text-foreground">
        <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${open ? '' : '-rotate-90'}`} />
        Скрытое за {HIDDEN_DAYS} дней: {pg.total}
      </button>
      {open && (
        <div className="space-y-2">
          <p className="px-1 text-xs text-muted-foreground">Вопросы коллегам и дела «сейчас гляну», которые дашборд придержал или счёл решёнными. Если он ошибся, верните запись в предложения.</p>
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {rows.map((p) => {
              const src = promiseSource(p);
              const place = p.channel?.trim();
              return (
                <li key={p.id} className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-start">
                  <div className="min-w-0 flex-1">
                    <p className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className={`rounded px-1.5 font-semibold ${SOURCE_CLASS[src]}`}>{SOURCE_LABEL[src]}</span>
                      {p.toWhom?.trim() && <span>→ {p.toWhom}</span>}
                      {place && place !== p.toWhom?.trim() && <span>{src === 'telegram' ? place : displayChannel(place)}</span>}
                    </p>
                    <p className="text-sm text-foreground">{p.action}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{hiddenReason(p)}</p>
                    {p.sourceText && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">Исходное сообщение</summary>
                        <div className="mt-1 rounded-sm bg-muted/50 p-2 text-xs text-muted-foreground"><SlackMarkdown text={p.sourceText} /></div>
                      </details>
                    )}
                    <p className="mt-1 text-xs text-muted-foreground"><SafeDate date={p.datetime} options={{ dateStyle: 'medium', timeStyle: 'short' }} localize /></p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 self-end sm:self-auto">
                    <button onClick={() => restore(p)} aria-label={`Вернуть: ${p.action}`} className="flex items-center gap-1 rounded-lg border border-input bg-background px-2.5 py-2 text-xs transition hover:bg-muted sm:py-1.5">
                      <RotateCcw className="h-3.5 w-3.5" />Вернуть
                    </button>
                    {p.permalink && (
                      <a href={p.permalink} target="_blank" rel="noopener noreferrer" title="Открыть переписку" className="rounded-lg p-2.5 text-muted-foreground transition hover:bg-muted hover:text-foreground sm:p-1.5">
                        <ExternalLink className="h-4 w-4" />
                      </a>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <Pagination {...pg.props} />
        </div>
      )}
    </section>
  );
}
