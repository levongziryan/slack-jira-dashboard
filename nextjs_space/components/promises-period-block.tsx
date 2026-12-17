'use client';

import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Copy, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { copyText } from '@/lib/clipboard';
import { promiseSource, SOURCE_CLASS, SOURCE_LABEL } from '@/lib/promise-source';

interface Row {
  id: string;
  action: string;
  toWhom: string;
  deadline: string;
  permalink: string;
}
interface Data {
  completed: Row[];
  taken: Row[];
  overdue: Row[];
}

const GROUPS: { key: keyof Data; title: string }[] = [
  { key: 'completed', title: 'Выполнено' },
  { key: 'taken', title: 'Новые, в работе' },
  { key: 'overdue', title: 'Просрочено' },
];

const ru = (iso: string) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : '');

function line(r: Row): string {
  const to = r.toWhom ? ` (${r.toWhom})` : '';
  const due = r.deadline ? `, срок ${ru(r.deadline)}` : '';
  return `${r.action}${to}${due}`;
}

// Мои обещания за период отчёта. Считается по базе дашборда, без модели.
export function PromisesPeriodBlock({ days }: { days: number }) {
  const [data, setData] = useState<Data | null>(null);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    let alive = true;
    fetch(`/api/promises/period?days=${days}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive) setData(d); })
      .catch(() => { if (alive) setData(null); });
    return () => { alive = false; };
  }, [days]);

  if (!data) return null;
  const total = data.completed.length + data.taken.length + data.overdue.length;

  const copyAll = async () => {
    const text = GROUPS
      .filter((g) => data[g.key].length > 0)
      .map((g) => `${g.title}:\n${data[g.key].map((r) => `- ${line(r)}`).join('\n')}`)
      .join('\n\n');
    const ok = await copyText(`Обещания за ${days} дн.\n\n${text}`);
    if (ok) toast.success('Скопировано');
    else toast.error('Не удалось скопировать');
  };

  return (
    <div className="border border-border rounded-lg overflow-hidden">
      <div className="flex items-center bg-muted/50">
        <button onClick={() => setOpen(!open)} className="flex flex-1 items-center gap-2 px-4 py-2.5 hover:bg-muted transition text-left">
          {open ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
          <span className="font-medium text-sm text-foreground">Мои обещания за {days} дн.</span>
          <span className="text-xs text-muted-foreground">
            выполнено {data.completed.length}, новых в работе {data.taken.length}, просрочено {data.overdue.length}
          </span>
        </button>
        {total > 0 && (
          <button onClick={copyAll} title="Копировать блок" aria-label="Копировать блок" className="mr-2 rounded-md p-1.5 text-muted-foreground transition hover:bg-muted hover:text-foreground">
            <Copy className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {open && (
        total === 0
          ? <p className="px-4 py-3 text-xs text-muted-foreground">За период нет выполненных, новых или просроченных обещаний.</p>
          : (
            <div className="divide-y divide-border">
              {GROUPS.filter((g) => data[g.key].length > 0).map((g) => (
                <div key={g.key} className="px-4 py-3">
                  <p className={`mb-1.5 text-xs font-medium ${g.key === 'overdue' ? 'text-red-600 dark:text-red-400' : 'text-foreground'}`}>
                    {g.title} ({data[g.key].length})
                  </p>
                  <ul className="space-y-1">
                    {data[g.key].map((r) => {
                      const src = promiseSource(r);
                      return (
                        <li key={r.id} className="flex items-start gap-2 text-xs text-muted-foreground">
                          <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${SOURCE_CLASS[src]}`}>{SOURCE_LABEL[src]}</span>
                          <span className="flex-1 min-w-0">{line(r)}</span>
                          {r.permalink && (
                            <a href={r.permalink} target="_blank" rel="noopener noreferrer" className="shrink-0 hover:text-foreground" aria-label="Открыть источник">
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )
      )}
    </div>
  );
}
