'use client';

import { useEffect, useState } from 'react';
import { BellRing, Check, Copy, ExternalLink, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { displayChannel } from '@/lib/channel-label';
import { copyText } from '@/lib/clipboard';
import { promiseSource, SOURCE_CLASS, SOURCE_LABEL } from '@/lib/promise-source';
import { reminderText, type WaitingGroup, type WaitingItem } from '@/lib/waiting';

interface Props { search: string; reloadToken?: number; onChange?: () => void }

const btn = 'inline-flex items-center gap-1 rounded-lg border border-input bg-background px-2.5 py-2 text-xs transition hover:bg-muted sm:py-1.5';
const ru = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

async function setStatus(id: string, status: string) {
  const res = await fetch(`/api/promises/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error ?? 'Не удалось сохранить');
}

/** Что обещали мне и мои вопросы без ответа: по людям, со сроками и готовым текстом напоминания. Сообщения сам дашборд не отправляет. */
export function WaitingSection({ search, reloadToken, onChange }: Props) {
  const [data, setData] = useState<{ today: string; groups: WaitingGroup[] } | null>(null);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<{ person: string; text: string } | null>(null); // открытое напоминание

  useEffect(() => {
    let alive = true;
    fetch('/api/promises/waiting')
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d?.error); return d; })
      .then((d) => { if (alive) { setData(d); setError(''); } })
      .catch((e) => { if (alive) setError(e?.message || 'Не удалось загрузить'); });
    return () => { alive = false; };
  }, [reloadToken]);

  const close = async (it: WaitingItem) => {
    setData((d) => d && { ...d, groups: d.groups.map((g) => ({ ...g, items: g.items.filter((x) => x.id !== it.id) })).filter((g) => g.items.length) });
    try {
      await setStatus(it.id, 'completed');
      const undo = () => setStatus(it.id, 'active').then(() => toast.success('Отменено'), (e) => toast.error(e.message)).finally(() => onChange?.());
      toast.success('Обещание закрыто', { duration: 8000, action: { label: 'Отменить', onClick: undo } });
    } catch (e: any) { toast.error(e?.message ?? 'Ошибка сети'); }
    onChange?.();
  };

  if (error) return <p className="py-12 text-center text-sm text-destructive">{error}</p>;
  if (!data) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  const q = search.trim().toLowerCase();
  const groups = data.groups
    .map((g) => ({ ...g, items: q && !g.person.toLowerCase().includes(q) ? g.items.filter((i) => `${i.action} ${i.channel}`.toLowerCase().includes(q)) : g.items }))
    .filter((g) => g.items.length > 0);
  if (groups.length === 0) {
    return <p className="py-12 text-center text-muted-foreground">{q ? 'По запросу ничего не найдено' : 'Никто ничего не должен. Сюда попадают принятые предложения с метками «мне обещали» и «жду ответа».'}</p>;
  }

  return (
    <div className="space-y-3">
      {groups.map((g) => {
        const open = draft?.person === g.person;
        return (
          <section key={g.person} className="overflow-hidden rounded-lg border border-border bg-card">
            <div className="flex flex-wrap items-center gap-2 bg-muted/50 px-4 py-2.5">
              <h2 className="text-sm font-semibold text-foreground">{g.person || 'Автор не записан'}</h2>
              <span className="text-xs text-muted-foreground">{g.items.length}</span>
              {g.items.some((i) => i.deadline && i.deadline < data.today) && <span className="overdue-badge">Есть просроченные</span>}
              <button
                onClick={() => setDraft(open ? null : { person: g.person, text: reminderText(g.items, data.today) })}
                aria-expanded={open}
                className={`${btn} ml-auto`}
              >
                <BellRing className="h-3.5 w-3.5" />Напомнить
              </button>
            </div>
            {open && (
              <div className="space-y-2 border-b border-border px-4 py-3">
                <textarea
                  value={draft.text}
                  onChange={(e) => setDraft({ ...draft, text: e.target.value })}
                  rows={Math.min(8, draft.text.split('\n').length + 1)}
                  aria-label="Текст напоминания"
                  className="w-full resize-y rounded-md border border-input bg-background p-2 text-sm"
                />
                <button
                  onClick={async () => ((await copyText(draft.text)) ? toast.success('Скопировано. Вставьте в переписку.') : toast.error('Не удалось скопировать'))}
                  className={btn}
                >
                  <Copy className="h-3.5 w-3.5" />Копировать
                </button>
              </div>
            )}
            <ul className="divide-y divide-border">
              {g.items.map((it) => {
                const src = promiseSource(it);
                return (
                  <li key={it.id} className="flex items-start gap-2 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-foreground">{it.action}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span className={`rounded px-1.5 font-semibold ${SOURCE_CLASS[src]}`}>{SOURCE_LABEL[src]}</span>
                        {it.channel && it.channel !== g.person && <span>{src === 'telegram' ? it.channel : displayChannel(it.channel)}</span>}
                        {it.deadline
                          ? <span className={it.deadline < data.today ? 'font-medium text-red-600 dark:text-red-400' : ''}>{it.deadline < data.today ? 'срок был' : 'до'} {ru(it.deadline)}</span>
                          : <span>без срока</span>}
                      </p>
                    </div>
                    <button onClick={() => close(it)} title="Выполнено" aria-label={`Выполнено: ${it.action}`} className="rounded-lg p-2.5 text-green-600 transition hover:bg-green-100 dark:hover:bg-green-900/30 sm:p-1.5">
                      <Check className="h-4 w-4" />
                    </button>
                    {it.permalink && (
                      <a href={it.permalink} target="_blank" rel="noopener noreferrer" title="Открыть переписку" className="rounded-lg p-2.5 text-muted-foreground transition hover:bg-muted hover:text-foreground sm:p-1.5">
                        <ExternalLink className="h-4 w-4" />
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
