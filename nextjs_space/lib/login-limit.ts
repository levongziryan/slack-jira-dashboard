// Ограничение попыток входа. Счётчики хранятся в памяти процесса: приложение работает
// одним контейнером, после перезапуска счётчики обнуляются.
//
// Правило: 5 неудачных попыток за 15 минут с одного IP или для одного email
// блокируют вход на 15 минут. Успешный вход сбрасывает счётчики этого IP и email.

const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const BLOCK_MS = 15 * 60 * 1000;
const MAX_KEYS = 10_000;

type Entry = { failures: number[]; blockedUntil: number };

const entries = new Map<string, Entry>();

function keysFor(ip: string | null, email: string): string[] {
  const keys = [`email:${email.trim().toLowerCase()}`];
  if (ip) keys.push(`ip:${ip}`);
  return keys;
}

function prune(now: number) {
  if (entries.size < MAX_KEYS) return;
  for (const [k, e] of entries) {
    if (e.blockedUntil < now && e.failures.every((t) => now - t > WINDOW_MS)) entries.delete(k);
  }
}

// Сколько миллисекунд ещё действует блокировка; 0, если вход разрешён.
export function loginBlockedFor(ip: string | null, email: string, now = Date.now()): number {
  let ms = 0;
  for (const k of keysFor(ip, email)) {
    const e = entries.get(k);
    if (e && e.blockedUntil > now) ms = Math.max(ms, e.blockedUntil - now);
  }
  return ms;
}

// Записывает неудачную попытку. Возвращает true, если после неё вход заблокирован.
export function registerLoginFailure(ip: string | null, email: string, now = Date.now()): boolean {
  prune(now);
  let blocked = false;
  for (const k of keysFor(ip, email)) {
    const e = entries.get(k) ?? { failures: [], blockedUntil: 0 };
    e.failures = e.failures.filter((t) => now - t <= WINDOW_MS);
    e.failures.push(now);
    if (e.failures.length >= MAX_FAILURES) {
      e.blockedUntil = now + BLOCK_MS;
      e.failures = [];
      blocked = true;
    }
    entries.set(k, e);
  }
  return blocked;
}

export function registerLoginSuccess(ip: string | null, email: string) {
  for (const k of keysFor(ip, email)) entries.delete(k);
}

// IP клиента. Nginx перед приложением перезаписывает X-Real-IP адресом соединения,
// поэтому заголовок подделать нельзя. X-Forwarded-For не используется: левую часть задаёт клиент.
export function clientIp(req: Request | undefined): string | null {
  const ip = req?.headers?.get('x-real-ip')?.trim();
  return ip || null;
}
