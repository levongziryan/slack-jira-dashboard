'use client';

import { useRef, useState, type ReactNode } from 'react';
import { canStartSwipe, SWIPE_TRIGGER, swipeAxis, swipeResult } from '@/lib/swipe';

export interface SwipeAction { label: string; className: string; run: () => void }

interface Props {
  right?: SwipeAction; // ведут вправо
  left?: SwipeAction;  // ведут влево
  disabled?: boolean;
  children: ReactNode;
}

/** Карточка со свайпом на сенсорном экране. Мышь не затрагивается: на компьютере есть кнопки. */
export function SwipeCard({ right, left, disabled, children }: Props) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number; axis: 'x' | 'y' | null } | null>(null);

  const reset = () => { start.current = null; setDx(0); };
  const action = dx > 0 ? right : dx < 0 ? left : undefined;
  const ready = Math.abs(dx) >= SWIPE_TRIGGER;

  return (
    <div
      className="relative touch-pan-y overflow-hidden rounded-lg"
      onTouchStart={(e) => {
        const t = e.touches[0];
        // поля ввода и выпадающие списки двигаются сами
        const inField = (e.target as HTMLElement).closest('input, select, textarea');
        start.current = !disabled && !inField && e.touches.length === 1 && canStartSwipe(t.clientX, window.innerWidth) ? { x: t.clientX, y: t.clientY, axis: null } : null;
      }}
      onTouchMove={(e) => {
        const s = start.current;
        if (!s) return;
        if (e.touches.length > 1) { reset(); return; }
        const mx = e.touches[0].clientX - s.x;
        s.axis ??= swipeAxis(mx, e.touches[0].clientY - s.y);
        if (s.axis === 'y') { reset(); return; }
        if (s.axis === 'x') setDx(mx > 0 ? (right ? mx : 0) : left ? mx : 0);
      }}
      onTouchEnd={() => {
        const side = start.current?.axis === 'x' ? swipeResult(dx) : null;
        reset();
        if (side === 'right') right?.run();
        else if (side === 'left') left?.run();
      }}
      onTouchCancel={reset}
    >
      {action && (
        <div aria-hidden className={`absolute inset-0 flex items-center px-4 text-sm font-semibold text-white ${dx > 0 ? 'justify-start' : 'justify-end'} ${action.className} ${ready ? '' : 'opacity-60'}`}>
          {action.label}
        </div>
      )}
      <div
        // фон под полупрозрачной карточкой, чтобы подпись действия не просвечивала
        className={dx ? 'relative rounded-lg bg-background' : 'relative transition-transform'}
        style={dx ? { transform: `translateX(${dx}px)` } : undefined}
      >
        {children}
      </div>
    </div>
  );
}
