'use client';

import { useEffect, useState } from 'react';
import { BellOff, Hash, Loader2, Trash2, User, X } from 'lucide-react';
import { toast } from 'sonner';
import { useModal } from '@/lib/use-escape';

type RuleRow = { id: string; source: string; type: string; label: string; value: string };
const SOURCE: Record<string, string> = { slack: 'Slack', jira: 'Jira', telegram: 'Telegram' };

// Список правил "не предлагать". Создаются кнопкой на карточке предложения, здесь удаляются.
export function SuggestRulesModal({ onClose }: { onClose: () => void }) {
  useModal(onClose);
  const [rules, setRules] = useState<RuleRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/suggest-rules')
      .then((r) => r.json())
      .then((d: any) => setRules(Array.isArray(d) ? d : []))
      .catch(() => toast.error('Не удалось загрузить правила'))
      .finally(() => setLoading(false));
  }, []);

  const remove = async (id: string) => {
    const res = await fetch(`/api/suggest-rules/${id}`, { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) { toast.error('Не удалось удалить'); return; }
    setRules((prev) => prev.filter((r) => r.id !== id));
    toast.success('Правило удалено');
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel sm:max-w-lg flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b border-border">
          <h2 className="font-display font-bold text-foreground flex items-center gap-2"><BellOff className="h-4 w-4 text-primary" />Не предлагать</h2>
          <button onClick={onClose} className="icon-btn" aria-label="Закрыть"><X className="h-4 w-4" /></button>
        </div>
        <div className="p-4 overflow-y-auto space-y-2">
          <p className="text-xs text-muted-foreground">Обещания из этих каналов и от этих людей не предлагаются. Правило добавляется кнопкой «Не предлагать...» на карточке предложения. На упоминания и отложенные правила не влияют.</p>
          {loading ? (
            <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : rules.length === 0 ? (
            <p className="text-center py-8 text-sm text-muted-foreground">Правил нет</p>
          ) : rules.map((r) => (
            <div key={r.id} className="flex items-center gap-2 p-2.5 rounded-lg border border-border bg-background">
              {r.type === 'author' ? <User className="h-4 w-4 text-primary shrink-0" /> : <Hash className="h-4 w-4 text-primary shrink-0" />}
              <p className="flex-1 min-w-0 text-sm text-foreground truncate">{r.label || r.value}</p>
              <span className="text-xs text-muted-foreground">{SOURCE[r.source] ?? r.source}</span>
              <button onClick={() => remove(r.id)} className="p-1.5 rounded-lg hover:bg-red-100 text-red-600 dark:hover:bg-red-900/30 transition shrink-0" title="Удалить" aria-label="Удалить правило">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
