'use client';

import { useCallback, useEffect, useState } from 'react';
import { X, RefreshCw, Trash2, Copy, ChevronDown, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import { useModal } from '@/lib/use-escape';
import { copyText } from '@/lib/clipboard';

type Row = { id: string; source: string; message: string; details: string | null; createdAt: string };

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

function prettyDetails(d: string | null): string {
  if (!d) return '';
  try { return JSON.stringify(JSON.parse(d), null, 2); } catch { return d; }
}

export function ErrorLogModal({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void }) {
  useModal(onClose);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/errors', { cache: 'no-store' });
      const d = await res.json();
      if (!res.ok) throw new Error(d?.error ?? `HTTP ${res.status}`);
      setRows(d.items ?? []);
    } catch (e: any) {
      setError(e?.message ?? 'Не удалось загрузить журнал');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const clear = async () => {
    if (!window.confirm('Очистить журнал ошибок?')) return;
    const res = await fetch('/api/errors', { method: 'DELETE' }).catch(() => null);
    if (res?.ok) { setRows([]); onChanged?.(); toast.success('Журнал очищен'); }
    else toast.error('Не удалось очистить журнал');
  };

  const copyRow = async (r: Row) => {
    const text = `${fmt(r.createdAt)} · ${r.source}\n${r.message}${r.details ? `\n${prettyDetails(r.details)}` : ''}`;
    if (await copyText(text)) toast.success('Скопировано');
  };

  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel sm:max-w-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-border bg-card px-4 py-3">
          <h2 className="text-base font-display font-bold">Журнал ошибок</h2>
          <div className="flex items-center gap-1">
            <button onClick={() => void load()} className="icon-btn" title="Обновить" aria-label="Обновить">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            {rows && rows.length > 0 && (
              <button onClick={() => void clear()} className="icon-btn" title="Очистить журнал" aria-label="Очистить журнал">
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button onClick={onClose} className="icon-btn" aria-label="Закрыть"><X className="h-4 w-4" /></button>
          </div>
        </div>
        <div className="p-4">
          <p className="mb-3 text-xs text-muted-foreground">
            Ошибки сервера и браузера за последние 30 дней, новые сверху. Токены и ключи в тексте скрыты.
          </p>
          {error && <p className="text-sm text-destructive">{error}</p>}
          {!error && rows === null && <p className="text-sm text-muted-foreground">Загрузка...</p>}
          {!error && rows?.length === 0 && <p className="text-sm text-muted-foreground">Ошибок нет.</p>}
          {rows && rows.length > 0 && (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {rows.map((r) => {
                const isOpen = open.has(r.id);
                return (
                  <li key={r.id} className="px-3 py-2">
                    <div className="flex items-start gap-2">
                      <button onClick={() => toggle(r.id)} className="mt-0.5 shrink-0 text-muted-foreground" aria-label={isOpen ? 'Свернуть' : 'Подробнее'} disabled={!r.details}>
                        {r.details ? (isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />) : <span className="inline-block h-4 w-4" />}
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                          <span className="tabular-nums">{fmt(r.createdAt)}</span>
                          <span className="font-medium text-foreground">{r.source}</span>
                        </div>
                        <p className="break-words text-sm">{r.message}</p>
                        {isOpen && r.details && (
                          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-2 text-[11px] leading-snug">{prettyDetails(r.details)}</pre>
                        )}
                      </div>
                      <button onClick={() => void copyRow(r)} className="icon-btn shrink-0" title="Скопировать" aria-label="Скопировать">
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
