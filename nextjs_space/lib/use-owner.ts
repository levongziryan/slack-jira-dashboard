'use client';

import { useEffect, useState } from 'react';

// Варианты имени владельца для selfToI/shortName в браузере. Один запрос на вкладку.
let cache: string[] | null = null;
let pending: Promise<string[]> | null = null;

function load(): Promise<string[]> {
  if (cache) return Promise.resolve(cache);
  pending ??= fetch('/api/me', { cache: 'no-store' })
    .then((r) => r.json())
    .then((d: any) => (cache = Array.isArray(d?.ownerNames) ? d.ownerNames : []))
    .catch(() => [])
    .finally(() => { pending = null; });
  return pending;
}

// Сбросить кэш после смены имени в настройках.
export function resetOwnerNames() { cache = null; }

export function useOwnerNames(): string[] {
  const [names, setNames] = useState<string[]>(cache ?? []);
  useEffect(() => { let alive = true; load().then((n) => { if (alive) setNames(n); }); return () => { alive = false; }; }, []);
  return names;
}
