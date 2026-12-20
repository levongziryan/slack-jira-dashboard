'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { pendingJob, resumeJob, runJob, type JobResult } from '@/lib/run-job';

type Which = 'slack' | 'jira' | 'telegram';
type Busy = Which | 'all';

const btnBase = 'flex items-center gap-1.5 px-2.5 sm:px-3 py-2 sm:py-1.5 text-xs rounded-lg border border-input bg-background text-foreground hover:bg-muted transition disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-background';

// Кнопки обновления: Slack, Jira и "Обновить всё" (если подключены обе системы). Каждая показывается, только если интеграция подключена.
// На телефоне при двух подключённых системах видна только кнопка "Обновить всё".
export function RefreshButton({ onDone, settingsVersion = 0 }: { onDone: () => void; settingsVersion?: number }) {
  const [connected, setConnected] = useState<Record<Which, boolean>>({ slack: false, jira: false, telegram: false });
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState<Busy | null>(null);

  useEffect(() => {
    let alive = true;
    fetch('/api/settings')
      .then((r) => r.json())
      .then((d: any) => {
        if (!alive) return;
        const set = new Set<string>((d?.items ?? []).filter((i: any) => i?.set).map((i: any) => String(i.key)));
        setConnected({ slack: set.has('SLACK_USER_TOKEN'), jira: set.has('JIRA_BASE_URL') && set.has('JIRA_PAT'), telegram: set.has('TELEGRAM_SESSION') && set.has('TELEGRAM_CHATS') });
      })
      .catch(() => {})
      .finally(() => alive && setReady(true));
    return () => { alive = false; };
  }, [settingsVersion]);

  // Разбор результата обновления Slack (общий для нового запуска и для продолжения после перезагрузки).
  const handleSlack = useCallback((r: JobResult) => {
      const data = r.data;
      if (data?.available === false) {
        setConnected((c) => ({ ...c, slack: false }));
        toast.error('Slack не подключён. Подключите Slack в настройках платформы.');
      } else if (data?.ok) {
        if (data?.warning) {
          toast.warning(`Обновлено, но есть проблема: ${data.warning}`, { duration: 20000 });
        } else {
          const parts: string[] = [];
          if ((data?.newMentions ?? 0) > 0) parts.push(`новых упоминаний: ${data.newMentions}`);
          if ((data?.newSaved ?? 0) > 0) parts.push(`новых отложенных: ${data.newSaved}`);
          if ((data?.incomingSuggested ?? 0) > 0) parts.push(`входящих обещаний: ${data.incomingSuggested}`);
          if ((data?.suggested ?? 0) > 0) parts.push(`новых предложений: ${data.suggested} («Обещания», «Предложения»)`);
          else if ((data?.diag?.analyzed ?? 0) > 0) parts.push(`проверено новых своих сообщений: ${data.diag.analyzed}, обязательств нет`);
          toast.success(parts.length > 0 ? `Slack обновлён: ${parts.join(', ')}` : 'Slack обновлён, новых данных нет');
        }
        onDone?.();
      } else {
        toast.error(data?.error ?? 'Ошибка обновления Slack');
      }
  }, [onDone]);

  const refreshSlack = useCallback(async () => {
    setLoading('slack');
    try {
      handleSlack(await runJob('slack-refresh', '/api/slack-refresh', { method: 'POST' }));
    } catch {
      toast.error('Ошибка сети');
    } finally {
      setLoading(null);
    }
  }, [handleSlack]);

  const handleJira = useCallback((r: JobResult) => {
      const data = r.data;
      if (data?.available === false) {
        setConnected((c) => ({ ...c, jira: false }));
        toast.error('Jira не подключена. Подключите Jira в настройках платформы.');
      } else if (data?.ok && data?.disabled) {
        // предложения из Jira выключены в «Подключениях»: сообщение показывает обновление задач
        onDone?.();
      } else if (data?.ok) {
        const n = data?.suggested ?? 0;
        toast.success(n > 0 ? `Jira обновлена: новых предложений ${n} («Обещания», «Предложения»)` : (data?.analyzed ?? 0) > 0 ? `Jira обновлена: проверено текстов ${data.analyzed}, обязательств нет` : 'Jira обновлена, новых данных нет');
        onDone?.();
      } else {
        toast.error(`Jira: ${data?.error ?? 'не удалось обновить'}`, { duration: 15000 });
      }
  }, [onDone]);

  const runIssues = () => runJob('jira-issues:open', '/api/jira/issues', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'open' }),
  });
  const reportIssues = (r: JobResult) => {
    if (r.ok) toast.success('Задачи Jira обновлены');
    else toast.error(`Задачи Jira: ${r.data?.error ?? 'не удалось обновить'}`);
  };

  const refreshJira = useCallback(async () => {
    setLoading('jira');
    try {
      const r = await runJob('jira-promises', '/api/jira/promises-refresh', { method: 'POST' });
      // Предложения выключены: кнопка обновляет список открытых задач.
      if (r.data?.disabled) reportIssues(await runIssues());
      handleJira(r);
    } catch {
      toast.error('Ошибка сети');
    } finally {
      setLoading(null);
    }
  }, [handleJira]);

  const handleTelegram = useCallback((r: JobResult) => {
    const data = r.data;
    if (data?.available === false) {
      setConnected((c) => ({ ...c, telegram: false }));
    } else if (data?.ok && data?.disabled) {
      toast.info('Telegram: предложения выключены в «Подключениях»');
    } else if (data?.ok) {
      const n = data?.suggested ?? 0;
      toast.success(n > 0 ? `Telegram: новых предложений ${n} («Обещания», «Предложения»)` : (data?.analyzed ?? 0) > 0 ? `Telegram: проверено сообщений ${data.analyzed}, обязательств нет` : 'Telegram: новых сообщений нет');
      onDone?.();
    } else {
      toast.error(`Telegram: ${data?.error ?? 'не удалось обновить'}`, { duration: 15000 });
    }
  }, [onDone]);

  const refreshTelegram = useCallback(async () => {
    setLoading('telegram');
    try {
      handleTelegram(await runJob('telegram-promises', '/api/telegram/promises-refresh', { method: 'POST' }));
    } catch {
      toast.error('Ошибка сети');
    } finally {
      setLoading(null);
    }
  }, [handleTelegram]);

  // Всё сразу: Slack, обещания из Jira и список задач Jira (открытые), параллельно, фоном на сервере.
  const refreshAll = useCallback(async () => {
    setLoading('all');
    try {
      const tg = connected.telegram
        ? runJob('telegram-promises', '/api/telegram/promises-refresh', { method: 'POST' }).catch(() => null)
        : Promise.resolve(null);
      const [s, j, iss, t] = await Promise.all([
        runJob('slack-refresh', '/api/slack-refresh', { method: 'POST' }).catch(() => null),
        runJob('jira-promises', '/api/jira/promises-refresh', { method: 'POST' }).catch(() => null),
        runIssues().catch(() => null),
        tg,
      ]);
      if (s) handleSlack(s); else toast.error('Slack: ошибка сети');
      if (j) handleJira(j); else toast.error('Jira: ошибка сети');
      if (!iss || !iss.ok) toast.error(`Задачи Jira: ${iss?.data?.error ?? 'не удалось обновить'}`);
      else if (j?.data?.disabled) toast.success('Задачи Jira обновлены');
      if (t) handleTelegram(t);
    } finally {
      setLoading(null);
    }
  }, [handleSlack, handleJira, handleTelegram, connected.telegram]);

  // Обновление, запущенное до перезагрузки страницы, дожидаемся и показываем результат (один раз при открытии).
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current) return;
    resumed.current = true;
    const items = [
      { key: 'slack-refresh', which: 'slack' as Which, handle: handleSlack },
      { key: 'jira-promises', which: 'jira' as Which, handle: handleJira },
      { key: 'telegram-promises', which: 'telegram' as Which, handle: handleTelegram },
    ].filter((x) => pendingJob(x.key));
    (async () => {
      for (const x of items) {
        setLoading(x.which);
        const r = await resumeJob(x.key).catch(() => null);
        setLoading(null);
        if (r) x.handle(r);
      }
    })();
  }, [handleSlack, handleJira, handleTelegram]);

  if (!ready) return null;
  const both = connected.slack && connected.jira;
  // при двух системах отдельные кнопки скрыты на телефоне
  const single = both ? `${btnBase} hidden sm:flex` : btnBase;
  // Крутится только нажатая кнопка, остальные на это время неактивны.
  const spin = (w: Which) => (loading === w ? 'animate-spin' : '');
  return (
    <>
      {both && (
        <button onClick={refreshAll} disabled={loading !== null} className={btnBase} title={connected.telegram ? "Обновить всё: Slack, Jira и Telegram" : "Обновить всё: Slack и Jira"} aria-label="Обновить всё">
          <RefreshCw className={`h-3.5 w-3.5 ${loading === 'all' ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">{loading === 'all' ? 'Обновление...' : 'Всё'}</span>
        </button>
      )}
      {connected.slack && (
        <button onClick={refreshSlack} disabled={loading !== null} className={single} title="Обновить из Slack" aria-label="Обновить из Slack">
          <RefreshCw className={`h-3.5 w-3.5 ${spin('slack')}`} />
          <span className="hidden sm:inline">{loading === 'slack' ? 'Обновление...' : 'Slack'}</span>
        </button>
      )}
      {connected.telegram && (
        <button onClick={refreshTelegram} disabled={loading !== null} className={single} title="Обещания из Telegram" aria-label="Обновить из Telegram">
          <RefreshCw className={`h-3.5 w-3.5 ${spin('telegram')}`} />
          <span className="hidden sm:inline">{loading === 'telegram' ? 'Обновление...' : 'Telegram'}</span>
        </button>
      )}
      {connected.jira && (
        <button onClick={refreshJira} disabled={loading !== null} className={single} title="Обновить из Jira" aria-label="Обновить из Jira">
          <RefreshCw className={`h-3.5 w-3.5 ${spin('jira')}`} />
          <span className="hidden sm:inline">{loading === 'jira' ? 'Обновление...' : 'Jira'}</span>
        </button>
      )}
    </>
  );
}
