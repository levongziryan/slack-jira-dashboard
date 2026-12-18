'use client';

import { useEffect } from 'react';

// Отмечает день, в который дашборд открыт на экране: при открытии и при возврате на вкладку, не чаще раза в час.
// Вкладка в фоне и автообновление данных посещением не считаются.
const EVERY_MS = 3600_000;
let lastSent = 0;

export function VisitTracker() {
  useEffect(() => {
    const ping = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastSent < EVERY_MS) return;
      const prev = lastSent;
      lastSent = Date.now();
      fetch('/api/metrics', { method: 'POST' }).then((r) => { if (!r.ok) lastSent = prev; }).catch(() => { lastSent = prev; });
    };
    ping();
    document.addEventListener('visibilitychange', ping);
    window.addEventListener('focus', ping);
    return () => { document.removeEventListener('visibilitychange', ping); window.removeEventListener('focus', ping); };
  }, []);
  return null;
}
