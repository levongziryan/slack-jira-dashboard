// Автообновление по расписанию: для каждого пользователя и каждого канала (Slack, Jira, Telegram)
// своя частота из настроек AUTO_REFRESH_*: минуты, times (точное время) или пусто (выключено).
// Рабочие дни, часы, точное время и часовой пояс общие для всех каналов: lib/schedule.ts.
// Раз в 5 минут планировщик проверяет, каким каналам пора обновиться, и вызывает те же маршруты,
// что и кнопки, фоновыми задачами. Время последнего запуска хранится в JiraCache (kind "autorefresh").
// Тот же планировщик отправляет утренний дайджест (DIGEST_TIME, lib/digest.ts), время прошлого хранится там же под ключом digest.
import { prisma } from '@/lib/prisma';
import { getUserSettings } from '@/lib/settings';
import { readCache, writeCache } from '@/lib/jira-cache';
import { internalToken } from '@/lib/internal-auth';
import { logError } from '@/lib/error-log';
import { isDue, parseMode, parseSchedule } from '@/lib/schedule';
import { digestDue, digestTime } from '@/lib/digest';
import { sendDigest } from '@/lib/digest-send';

type Channel = 'slack' | 'jira' | 'telegram';
const KEY: Record<Channel, 'AUTO_REFRESH_SLACK' | 'AUTO_REFRESH_JIRA' | 'AUTO_REFRESH_TELEGRAM'> = {
  slack: 'AUTO_REFRESH_SLACK',
  jira: 'AUTO_REFRESH_JIRA',
  telegram: 'AUTO_REFRESH_TELEGRAM',
};
// Что обновляется по каналу: те же маршруты, что у кнопок.
const CALLS: Record<Channel, { path: string; body?: unknown }[]> = {
  slack: [{ path: '/api/slack-refresh' }],
  jira: [{ path: '/api/jira/promises-refresh' }, { path: '/api/jira/issues', body: { status: 'open' } }],
  telegram: [{ path: '/api/telegram/promises-refresh' }],
};
// Подключён ли канал (по наличию настроек), чтобы не дёргать неподключённые.
function connected(ch: Channel, s: Record<string, string | undefined>): boolean {
  if (ch === 'slack') return Boolean(s.SLACK_USER_TOKEN || process.env.SLACK_USER_TOKEN);
  if (ch === 'jira') return Boolean((s.JIRA_BASE_URL || process.env.JIRA_BASE_URL) && (s.JIRA_PAT || process.env.JIRA_PAT));
  return Boolean(s.TELEGRAM_SESSION && s.TELEGRAM_CHATS);
}

const TICK_MS = 5 * 60 * 1000;
const g = globalThis as unknown as { __autoRefreshTimer?: NodeJS.Timeout; __autoRefreshBusy?: boolean };

async function call(userId: string, path: string, body?: unknown) {
  const port = process.env.PORT || '3000';
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Run-As-Job': '1',
      'x-internal-token': internalToken(),
      'x-internal-user': userId,
    },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok && res.status !== 202) {
    const d: any = await res.json().catch(() => null);
    throw new Error(`${path}: HTTP ${res.status} ${String(d?.error ?? '').slice(0, 200)}`);
  }
}

export async function autoRefreshTick() {
  if (g.__autoRefreshBusy) return;
  g.__autoRefreshBusy = true;
  try {
    const users = await prisma.user.findMany({ select: { id: true } });
    for (const u of users) {
      const s = (await getUserSettings(u.id)) as Record<string, string | undefined>;
      const last = (await readCache<Record<string, string>>(u.id, 'autorefresh'))?.data ?? {};
      const schedule = parseSchedule(s);
      let changed = false;
      for (const ch of Object.keys(KEY) as Channel[]) {
        const mode = parseMode(s[KEY[ch]]);
        if (mode === null || !connected(ch, s)) continue;
        const prev = Date.parse(last[ch] ?? '');
        if (!isDue(mode, Number.isNaN(prev) ? null : new Date(prev), new Date(), schedule)) continue;
        last[ch] = new Date().toISOString();
        changed = true;
        for (const c of CALLS[ch]) {
          try { await call(u.id, c.path, c.body); }
          catch (e) { await logError(u.id, `автообновление: ${ch}`, e); }
        }
      }
      const dTime = digestTime(s.DIGEST_TIME);
      if (dTime !== null && s.TELEGRAM_SESSION) {
        const prev = Date.parse(last.digest ?? '');
        if (Number.isNaN(prev)) {
          // дайджест только что включён: первый уйдёт в ближайшее время отправки, а не сразу после сохранения
          last.digest = new Date().toISOString();
          changed = true;
        } else if (digestDue(dTime, new Date(prev), new Date(), schedule)) {
          last.digest = new Date().toISOString();
          changed = true;
          try { await sendDigest(u.id, { since: new Date(prev) }); }
          catch (e) { await logError(u.id, 'утренний дайджест', e); }
        }
      }
      if (changed) await writeCache(u.id, 'autorefresh', last);
    }
  } catch (e: any) {
    console.error('[autorefresh]', e?.message ?? e);
  } finally {
    g.__autoRefreshBusy = false;
  }
}

export function startAutoRefresh() {
  if (g.__autoRefreshTimer) return;
  // первый запуск через минуту после старта, дальше каждые 5 минут
  setTimeout(() => void autoRefreshTick(), 60_000);
  g.__autoRefreshTimer = setInterval(() => void autoRefreshTick(), TICK_MS);
  console.log('[autorefresh] планировщик запущен');
}
