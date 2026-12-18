'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BarChart3, BellOff, KeyRound, LogOut, Palette, ScrollText, Settings, SlidersHorizontal } from 'lucide-react';

// Одна кнопка настроек в шапке вместо пяти иконок без подписей.
// На телефоне меню открывается нижним листом, на компьютере - выпадающим списком под кнопкой.
// Лист выводится в body через портал: у шапки есть backdrop-filter, и внутри неё position: fixed
// считается от шапки, а не от экрана (в iOS лист оказывался внутри шапки и не работал).
type Item = { key: string; label: string; hint: string; icon: React.ReactNode; badge?: number; danger?: boolean; onClick: () => void };

export function AppMenu({
  recentErrors,
  onConnections,
  onPriorities,
  onSuggestRules,
  onAppearance,
  onMetrics,
  onErrors,
  onSignOut,
}: {
  recentErrors: number;
  onConnections: () => void;
  onPriorities: () => void;
  onSuggestRules: () => void;
  onAppearance: () => void;
  onMetrics: () => void;
  onErrors: () => void;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (boxRef.current?.contains(t) || sheetRef.current?.contains(t)) return;
      setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { window.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [open]);

  const pick = (fn: () => void) => () => { setOpen(false); fn(); };
  const items: Item[] = [
    { key: 'conn', label: 'Подключения', hint: 'Slack, Jira, Telegram, модель, таблица', icon: <KeyRound className="h-4 w-4" />, onClick: pick(onConnections) },
    { key: 'prio', label: 'Приоритеты', hint: 'Избранные каналы, люди, треды', icon: <SlidersHorizontal className="h-4 w-4" />, onClick: pick(onPriorities) },
    { key: 'mute', label: 'Не предлагать', hint: 'Каналы и люди без предложений', icon: <BellOff className="h-4 w-4" />, onClick: pick(onSuggestRules) },
    { key: 'look', label: 'Оформление', hint: 'Тема, цвета, шрифт', icon: <Palette className="h-4 w-4" />, onClick: pick(onAppearance) },
    { key: 'metrics', label: 'Метрики', hint: 'Точность, выполнение, расход на модель', icon: <BarChart3 className="h-4 w-4" />, onClick: pick(onMetrics) },
    // Журнал - справочный раздел: без красной отметки, только число в подписи.
    { key: 'log', label: 'Журнал ошибок', hint: recentErrors > 0 ? `Ошибок за сутки: ${recentErrors}` : 'Ошибки системы за 30 дней', icon: <ScrollText className="h-4 w-4" />, onClick: pick(onErrors) },
    { key: 'out', label: 'Выйти', hint: '', icon: <LogOut className="h-4 w-4" />, danger: true, onClick: pick(onSignOut) },
  ];

  const list = (
    <ul className="p-1">
      {items.map((it) => (
        <li key={it.key}>
          <button
            onClick={it.onClick}
            className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-muted ${it.danger ? 'text-destructive' : 'text-foreground'}`}
          >
            <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${it.danger ? 'bg-destructive/10' : 'bg-muted'}`}>{it.icon}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{it.label}</span>
              {it.hint && <span className="block truncate text-xs text-muted-foreground">{it.hint}</span>}
            </span>
            {it.badge ? <span className="rounded-full bg-destructive px-1.5 text-xs font-bold leading-5 text-destructive-foreground">{it.badge}</span> : null}
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <div ref={boxRef} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="icon-btn relative"
        title="Настройки"
        aria-label="Настройки"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Settings className="h-4 w-4" />
      </button>
      {open && (
        <>
          {/* компьютер: выпадающий список */}
          <div role="menu" className="absolute right-0 top-[calc(100%+0.5rem)] z-50 hidden w-72 rounded-2xl border border-border bg-popover shadow-lg sm:block">
            {list}
          </div>
          {/* телефон: нижний лист поверх всей страницы */}
          {mounted && createPortal(
            <div className="modal-backdrop sm:hidden" onClick={() => setOpen(false)}>
              <div ref={sheetRef} role="menu" className="modal-panel" onClick={(e) => e.stopPropagation()}>
                <div className="mx-auto mt-2 h-1 w-9 rounded-full bg-border" />
                <p className="px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Настройки</p>
                {list}
              </div>
            </div>,
            document.body,
          )}
        </>
      )}
    </div>
  );
}
