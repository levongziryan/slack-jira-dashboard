import { randomUUID } from 'crypto';
import { auth } from '@/auth';

// Внутренние вызовы маршрутов от планировщика автообновления (lib/autorefresh.ts).
// Токен создаётся при старте процесса и живёт только в памяти: снаружи его не узнать,
// а запросы планировщика идут на 127.0.0.1 внутри того же процесса.
const g = globalThis as unknown as { __internalToken?: string };
export function internalToken(): string {
  return (g.__internalToken ??= randomUUID());
}

// Пользователь запроса: из сессии браузера или из внутреннего вызова планировщика.
export async function requestUserId(req: Request): Promise<string | null> {
  const token = req.headers.get('x-internal-token');
  const user = req.headers.get('x-internal-user');
  if (token && user && g.__internalToken && token === g.__internalToken) return user;
  const session = await auth();
  return session?.user?.id ?? null;
}
