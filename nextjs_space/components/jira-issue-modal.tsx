'use client';

import { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { useModal } from '@/lib/use-escape';

interface Props {
  promise: { id: string; action: string; deadline: string; sourceText: string; permalink: string };
  onClose: () => void;
  onCreated: (key: string) => void;
}

const PROJECT_KEY = 'jira-new-project'; // последний выбранный проект, хранится в браузере
const field = 'w-full mt-1 px-3 py-1.5 text-sm rounded-lg border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring';

async function getJson(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d?.error ?? 'Ошибка сети');
  return d;
}

/** Создание задачи Jira из обещания. */
export function JiraIssueModal({ promise, onClose, onCreated }: Props) {
  useModal(onClose);
  const [projects, setProjects] = useState<{ key: string; name: string }[]>([]);
  const [project, setProject] = useState('');
  const [types, setTypes] = useState<string[]>([]);
  const [type, setType] = useState('');
  const [summary, setSummary] = useState(promise.action.slice(0, 255));
  const [description, setDescription] = useState(
    [promise.sourceText, promise.deadline && `Срок: ${promise.deadline}`, promise.permalink && `Источник: ${promise.permalink}`].filter(Boolean).join('\n\n'),
  );
  const [assignToMe, setAssignToMe] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    getJson('/api/jira/links?create=1').then((d) => {
      const list = d.projects ?? [];
      setProjects(list);
      const last = window.localStorage.getItem(PROJECT_KEY);
      setProject(list.some((p: any) => p.key === last) ? last! : list[0]?.key ?? '');
    }).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!project) return;
    let alive = true;
    setTypes([]); setType('');
    getJson(`/api/jira/links?project=${project}`).then((d) => {
      if (!alive) return;
      const list: string[] = d.types ?? [];
      setTypes(list);
      setType(list.find((t) => /^(задача|task)$/i.test(t)) ?? list[0] ?? '');
    }).catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [project]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true); setError('');
    try {
      const d = await getJson('/api/jira/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ promiseId: promise.id, project, type, summary, description, assignToMe }),
      });
      window.localStorage.setItem(PROJECT_KEY, project);
      toast.success(`Создана задача ${d.key}`);
      onCreated(d.key);
    } catch (err: any) { setError(err.message); }
    setSaving(false);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel sm:max-w-md" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-border p-4">
          <h2 className="font-display font-bold text-foreground">Задача Jira из обещания</h2>
          <button onClick={onClose} className="icon-btn" aria-label="Закрыть"><X className="h-4 w-4" /></button>
        </div>
        <form onSubmit={submit} className="space-y-3 p-4">
          <label className="block text-xs font-medium text-foreground">Проект
            <select value={project} onChange={(e) => setProject(e.target.value)} className={field}>
              {projects.map((p) => <option key={p.key} value={p.key}>{p.key} · {p.name}</option>)}
            </select>
          </label>
          <label className="block text-xs font-medium text-foreground">Тип
            <select value={type} onChange={(e) => setType(e.target.value)} disabled={!types.length} className={field}>
              {types.map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
          <label className="block text-xs font-medium text-foreground">Название
            <input value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={255} required className={field} />
          </label>
          <label className="block text-xs font-medium text-foreground">Описание
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={5} className={field} />
          </label>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input type="checkbox" checked={assignToMe} onChange={(e) => setAssignToMe(e.target.checked)} className="rounded-sm border-input" />
            Назначить на меня
          </label>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <button type="submit" disabled={saving || !type || !summary.trim()}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary py-2 text-sm font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-60">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}Создать в Jira
          </button>
        </form>
      </div>
    </div>
  );
}
