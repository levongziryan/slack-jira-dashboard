'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { signOut } from 'next-auth/react';
import { useDashboardData } from '@/components/viz/abacus-dashboard';
import { KpiTiles, type KpiKey } from '@/components/kpi-tiles';
import { MentionsSection } from '@/components/mentions-section';
import { SavedSection } from '@/components/saved-section';
import { PromisesSection } from '@/components/promises-section';
import { WaitingSection } from '@/components/waiting-section';
import { TrashSection } from '@/components/trash-section';
import { JiraSection } from '@/components/jira-section';
import { WeeklyReportSection } from '@/components/weekly-report-section';
import { StatusesSection } from '@/components/statuses-section';
import { toast } from 'sonner';
import { RefreshButton } from '@/components/refresh-button';
import { AddPromiseModal } from '@/components/add-promise-modal';
import { PrioritySettingsModal } from '@/components/priority-settings-modal';
import { SuggestRulesModal } from '@/components/suggest-rules-modal';
import { ConnectionsModal } from '@/components/connections-modal';
import { AppearanceModal } from '@/components/appearance-modal';
import { ErrorLogModal } from '@/components/error-log-modal';
import { MetricsModal } from '@/components/metrics-modal';
import { VisitTracker } from '@/components/visit-tracker';
import { AppMenu } from '@/components/app-menu';
import { ErrorReporter } from '@/components/error-reporter';
import { runJob } from '@/lib/run-job';
import { SafeDate } from '@/components/safe-format';
import { MessageSquare, ListChecks, Plus, Search, Filter, Bookmark, Trash2, Bug, FileText, MoreHorizontal, ClipboardCheck, ChevronDown } from 'lucide-react';

interface Props { userName: string }

// Состояния раздела «Обещания»: в меню это один пункт, между ними переключатель внутри раздела.
const PROMISE_STATES = [
  { key: 'active', label: 'Активные', short: 'Активные' },
  { key: 'suggested', label: 'Предложения', short: 'Новые' },
  { key: 'waiting', label: 'Жду', short: 'Жду' },
  { key: 'completed', label: 'Выполненные', short: 'Готово' },
] as const;
const isPromiseTab = (tab: string) => PROMISE_STATES.some((x) => x.key === tab);

type Tab = 'mentions' | 'waiting' | 'active' | 'suggested' | 'completed' | 'saved' | 'trash' | 'jira' | 'reports' | 'statuses';

export function DashboardClient({ userName }: Props) {
  const [ws, setWs] = useState<{ name: string; icon: string | null }>({ name: '', icon: null });
  const [logoFailed, setLogoFailed] = useState(false);
  useEffect(() => {
    fetch('/api/workspace')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setWs({ name: d.name ?? '', icon: d.icon ?? null }); })
      .catch(() => {});
  }, []);
  const [tab, setTab] = useState<Tab>('active');
  const [search, setSearch] = useState('');
  const [channel, setChannel] = useState('');
  const [person, setPerson] = useState('');
  const [priorityOnly, setPriorityOnly] = useState(false);
  const [days, setDays] = useState(0);
  const [overdue, setOverdue] = useState(false);
  const [openOnly, setOpenOnly] = useState(false);
  const priorityAll = priorityOnly && days === 0 && ['mentions', 'active', 'suggested', 'completed'].includes(tab);
  const kpiSelected: KpiKey | null =
    priorityOnly && openOnly ? 'priority'
    : tab === 'active' ? (overdue ? 'overdue' : 'active')
    : tab === 'mentions' && days === 7 ? 'mentions7d'
    : null;
  const selectKpi = (key: KpiKey) => {
    const same = kpiSelected === key;
    setChannel(''); setPerson(''); setSearch(''); setPriorityOnly(false); setDays(0); setOverdue(false); setOpenOnly(false);
    if (key === 'active') { setTab('active'); return; }
    if (key === 'overdue') { setTab('active'); setOverdue(!same); return; }
    setTab('mentions');
    if (key === 'priority') { if (!same) { setPriorityOnly(true); setOpenOnly(true); } return; }
    if (!same) setDays(7);
  };
  const [showAdd, setShowAdd] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showSuggestRules, setShowSuggestRules] = useState(false);
  const [showConnections, setShowConnections] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [settingsVersion, setSettingsVersion] = useState(0);
  const { data, dataAsOf } = useDashboardData('/api/dashboard', 60_000, refreshKey);
  const [prioCounts, setPrioCounts] = useState<Record<string, number>>({});
  const setPrio = useCallback((k: string, n: number) => setPrioCounts((c) => (c[k] === n ? c : { ...c, [k]: n })), []);
  const prioKeys = openOnly ? ['m', 'a', 's'] : ['m', 'a', 's', 'c'];
  const prioEmpty = prioKeys.every((k) => prioCounts[k] === 0);
  const [filters, setFilters] = useState<{ channels: { value: string; label: string }[]; authors: string[]; recipients: string[] }>({ channels: [], authors: [], recipients: [] });
  const [rules, setRules] = useState<{ id: string; type: string; value: string; label: string }[]>([]);
  const loadRules = useCallback(() => {
    fetch('/api/priority-rules').then((r) => r.json()).then((d: any) => setRules(Array.isArray(d) ? d : [])).catch(() => {});
  }, []);
  useEffect(() => { loadRules(); }, [loadRules]);
  const [suggestedCount, setSuggestedCount] = useState(0);
  const [savedCount, setSavedCount] = useState(0);
  const [trashCount, setTrashCount] = useState(0);
  const [autoRefreshing, setAutoRefreshing] = useState(false);
  const tabsRef = useRef<HTMLDivElement>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [showAppearance, setShowAppearance] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [showMetrics, setShowMetrics] = useState(false);
  const [recentErrors, setRecentErrors] = useState(0);

  useEffect(() => {
    fetch('/api/filters').then((r) => r.json()).then((d: any) => setFilters(d ?? { channels: [], authors: [], recipients: [] })).catch(() => {});
  }, []);

  // One-time refresh from Slack right after login (NOT on plain page reload).
  useEffect(() => {
    let flag = false;
    try { flag = sessionStorage.getItem('slackRefreshOnLogin') === '1'; } catch {}
    if (!flag) return;
    try { sessionStorage.removeItem('slackRefreshOnLogin'); } catch {}
    setAutoRefreshing(true);
    const t = toast.loading('Обновляю данные из Slack...');
    runJob('slack-refresh', '/api/slack-refresh', { method: 'POST' })
      .then((r) => r.data)
      .then((d: any) => {
        if (d?.ok) {
          if (d?.warning) toast.warning(`Данные обновлены, но: ${d.warning}`, { id: t, duration: 20000 });
          else toast.success('Данные обновлены из Slack', { id: t });
          setRefreshKey((k) => k + 1);
        }
        else if (d?.available === false) toast.error('Slack не подключён', { id: t });
        else toast.error(d?.error ?? 'Не удалось обновить', { id: t });
      })
      .catch(() => toast.error('Ошибка сети при обновлении', { id: t }))
      .finally(() => setAutoRefreshing(false));
  }, []);

  useEffect(() => {
    fetch('/api/promises?status=suggested&count=1')
      .then((r) => r.json())
      .then((d: any) => setSuggestedCount(Number(d?.total) || 0))
      .catch(() => {});
    fetch('/api/saved-items?handled=false&count=1')
      .then((r) => r.json())
      .then((d: any) => setSavedCount(Number(d?.total) || 0))
      .catch(() => {});
    fetch('/api/trash?count=1')
      .then((r) => r.json())
      .then((d: any) => setTrashCount(Number(d?.total) || 0))
      .catch(() => {});
  }, [refreshKey]);

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);

  // Отметка на кнопке журнала: есть ошибки за последние 24 часа.
  const loadErrorCount = useCallback(() => {
    fetch('/api/errors?summary=1', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: any) => setRecentErrors(Number(d?.recent) || 0))
      .catch(() => {});
  }, []);
  useEffect(() => { loadErrorCount(); }, [refreshKey, loadErrorCount]);

  // На телефоне вкладки не помещаются в ширину: при смене вкладки центрируем активную в прокручиваемом ряду.
  useEffect(() => {
    const box = tabsRef.current;
    const el = box?.querySelector<HTMLElement>('[data-active="true"]');
    if (!box || !el) return;
    box.scrollTo({ left: el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2, behavior: 'smooth' });
  }, [tab]);

  // Фильтры по каналу, человеку и приоритету относятся только к упоминаниям и обещаниям.
  const withFilters = ['mentions', 'active', 'suggested', 'completed'].includes(tab);
  // Звёздочки берутся из настроек избранного: правила приоритета по каналам и авторам (треды в фильтры не попадают).
  const priorityChips = rules
    .filter((r) => r.type === 'channel' || r.type === 'author')
    .map((r) => ({ kind: r.type as 'channel' | 'author', label: r.label || r.value, value: r.value }));
  const priorityChannels = priorityChips.filter((c) => c.kind === 'channel').map((c) => c.value);

  const tabs: { key: Tab; label: string; icon: React.ReactNode; badge?: number }[] = [
    { key: 'active', label: 'Обещания', icon: <ListChecks className="h-4 w-4" />, badge: suggestedCount },
    { key: 'mentions', label: 'Упоминания', icon: <MessageSquare className="h-4 w-4" /> },
    { key: 'saved', label: 'Отложенные', icon: <Bookmark className="h-4 w-4" />, badge: savedCount },
    { key: 'jira', label: 'Задачи Jira', icon: <Bug className="h-4 w-4" /> },
    { key: 'reports', label: 'Отчет Jira', icon: <FileText className="h-4 w-4" /> },
    { key: 'statuses', label: 'Статусы Jira', icon: <ClipboardCheck className="h-4 w-4" /> },
    { key: 'trash', label: 'Корзина', icon: <Trash2 className="h-4 w-4" />, badge: trashCount },
  ];

  const isCurrent = (key: Tab) => key === tab || (key === 'active' && isPromiseTab(tab));

  // Смена раздела: фильтры сбрасываются, меню "Ещё" и панель фильтров закрываются.
  const selectTab = (key: Tab) => {
    setTab(key); setChannel(''); setPerson(''); setSearch(''); setPriorityOnly(false); setDays(0); setOverdue(false); setOpenOnly(false);
    setMoreOpen(false); setFiltersOpen(false);
  };
  const activeFilters = (channel ? 1 : 0) + (person ? 1 : 0) + (priorityOnly ? 1 : 0);

  return (
    <div className="min-h-app bg-background">
      {/* Header */}
      <header className="navbar sticky top-0 z-30 pt-[env(safe-area-inset-top)]">
        <div className="flex items-center justify-between gap-2 px-4 py-3 max-w-7xl lg:max-w-[90rem] mx-auto">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 shrink-0 rounded-lg bg-primary flex items-center justify-center overflow-hidden">
              {ws.icon && !logoFailed ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={ws.icon}
                  alt={ws.name || 'Slack'}
                  className="w-full h-full object-cover"
                  onError={() => setLogoFailed(true)}
                />
              ) : (
                <MessageSquare className="h-4 w-4 text-primary-foreground" />
              )}
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-display font-bold text-foreground truncate">
                {ws.name || 'Slack'}
              </h1>
              <p className="text-xs text-muted-foreground truncate">{userName}</p>
            </div>
          </div>
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <RefreshButton onDone={refresh} settingsVersion={settingsVersion} />
            <AppMenu
              recentErrors={recentErrors}
              onConnections={() => setShowConnections(true)}
              onPriorities={() => setShowSettings(true)}
              onSuggestRules={() => setShowSuggestRules(true)}
              onAppearance={() => setShowAppearance(true)}
              onMetrics={() => setShowMetrics(true)}
              onErrors={() => setShowErrors(true)}
              onSignOut={() => signOut({ redirectTo: '/login' })}
            />
          </div>
        </div>
      </header>

      <div className="lg:mx-auto lg:flex lg:max-w-[90rem] lg:gap-2">
      {/* Боковая панель разделов: только на широком экране (от 1024 px) */}
      <aside className="hidden lg:block w-60 shrink-0 pl-4 pt-4">
        <nav aria-label="Разделы" className="sticky top-[calc(4.5rem+env(safe-area-inset-top))] space-y-0.5">
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => selectTab(t.key)}
              aria-current={isCurrent(t.key) ? 'page' : undefined}
              className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm transition ${
                isCurrent(t.key) ? 'bg-primary/10 text-primary font-semibold' : 'text-foreground hover:bg-muted'
              }`}
            >
              {t.icon}
              <span className="flex-1 truncate text-left">{t.label}</span>
              {t.badge ? <span className="min-w-[1.25rem] rounded-full bg-primary px-1.5 text-center text-xs font-bold leading-5 text-primary-foreground">{t.badge}</span> : null}
            </button>
          ))}
        </nav>
      </aside>
      <main className="min-w-0 flex-1">
      {/* KPI Strip via viz kit */}
      <div className="max-w-7xl mx-auto">
        <KpiTiles rows={data?.kpis} selected={kpiSelected} onSelect={selectKpi} />
      </div>

      {/* Data as of */}
      {dataAsOf && (
        <div className="max-w-7xl mx-auto px-4 py-1">
          <p className="text-xs text-muted-foreground">
            Данные на: <SafeDate date={dataAsOf} options={{ dateStyle: 'medium', timeStyle: 'short' }} localize />
          </p>
        </div>
      )}

      {/* Tabs */}
      <div className="max-w-7xl mx-auto px-4 sm:pt-4 lg:pt-0">
        <div ref={tabsRef} className="relative hidden sm:flex lg:hidden gap-1 border-b border-border overflow-x-auto no-scrollbar -mx-4 px-4">
          {tabs.map((t) => (
            <button
              key={t.key}
              data-active={isCurrent(t.key)}
              onClick={() => {
                const y = window.scrollY;
                selectTab(t.key);
                // Preserve scroll across the tab switch (no jump to top). Re-apply over
                // ~500ms so the position still holds once async content has loaded and the
                // page has grown back to full height.
                [0, 60, 140, 260, 400, 550].forEach((ms) =>
                  setTimeout(() => window.scrollTo(0, y), ms)
                );
              }}

              className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 sm:px-4 py-2.5 sm:py-2 text-sm font-medium border-b-2 transition ${
                isCurrent(t.key)
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {t.icon}
              {t.label}
              {t.badge ? (
                <span className="ml-1 inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1 rounded-full bg-primary text-primary-foreground text-xs font-bold">
                  {t.badge}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      </div>

      {/* Состояние обещаний. Поиск и фильтры при переключении остаются */}
      {isPromiseTab(tab) && (
        <div className="max-w-7xl mx-auto px-4 pt-3">
          <div role="group" aria-label="Состояние обещаний" className="flex gap-1 rounded-xl bg-muted p-1 sm:w-fit">
            {PROMISE_STATES.map((x) => (
              <button
                key={x.key}
                onClick={() => { setTab(x.key); setOverdue(false); if (x.key === 'waiting') { setPriorityOnly(false); setOpenOnly(false); } }}
                aria-pressed={tab === x.key}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium transition sm:px-4 sm:py-1.5 sm:text-sm ${
                  tab === x.key ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <span className="sm:hidden">{x.short}</span><span className="hidden sm:inline">{x.label}</span>
                {x.key === 'suggested' && suggestedCount > 0 && (
                  <span className="min-w-[1.25rem] rounded-full bg-primary px-1 text-center text-xs font-bold leading-5 text-primary-foreground">{suggestedCount}</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="max-w-7xl mx-auto px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Search */}
          <div className="relative min-w-0 flex-1 basis-40 sm:flex-[1.3] sm:min-w-[12rem]">
            <Search className="absolute left-2.5 top-3 sm:top-2 h-3.5 w-3.5 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск..."
              className="pl-8 pr-3 py-2.5 sm:py-1.5 w-full text-sm rounded-lg border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>

          {withFilters && (<>
          {/* Телефон: фильтры свёрнуты под кнопку, на компьютере видны всегда */}
          <button
            onClick={() => setFiltersOpen((v) => !v)}
            aria-expanded={filtersOpen}
            className={`sm:hidden flex items-center gap-1.5 px-3 py-2.5 text-sm rounded-lg border transition ${activeFilters ? 'border-primary text-primary' : 'border-input text-muted-foreground'}`}
          >
            <Filter className="h-3.5 w-3.5" />
            Фильтры{activeFilters ? ` (${activeFilters})` : ''}
            <ChevronDown className={`h-3.5 w-3.5 transition ${filtersOpen ? 'rotate-180' : ''}`} />
          </button>
          <div className={`${filtersOpen ? 'flex' : 'hidden'} w-full flex-wrap items-center gap-2 sm:contents`}>
          {/* Channel filter */}
          <select
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
            className="flex-1 min-w-0 sm:min-w-[10rem] px-3 py-2.5 sm:py-1.5 text-sm rounded-lg border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
          >
            <option value="">Все каналы</option>
            {(filters?.channels ?? []).map((c) => (
              <option key={c.value} value={c.value}>{priorityChannels.includes(c.value) ? `⭐ ${c.label}` : c.label}</option>
            ))}
          </select>

          {/* Person filter */}
          <select
            value={person}
            onChange={(e) => setPerson(e.target.value)}
            className="flex-1 min-w-0 sm:min-w-[10rem] px-3 py-2.5 sm:py-1.5 text-sm rounded-lg border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
          >
            <option value="">{tab === 'mentions' ? 'Все авторы' : 'Все адресаты'}</option>
            {(tab === 'mentions' ? filters?.authors ?? [] : filters?.recipients ?? []).map((p: string) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>

          {/* Priority toggle */}
          <button
            onClick={() => { setPriorityOnly(!priorityOnly); setOpenOnly(false); }}
            className={`flex items-center gap-1 px-3 py-1.5 text-sm rounded-lg border transition ${
              priorityOnly
                ? 'bg-amber-100 border-amber-300 text-amber-800 dark:bg-amber-900/40 dark:border-amber-700 dark:text-amber-300'
                : 'border-input bg-background text-muted-foreground hover:bg-muted'
            }`}
          >
            <Filter className="h-3.5 w-3.5" />
            Приоритетное
          </button>

          {/* Quick filter chips */}
          {priorityChips.map((chip) => (
            <button
              key={`${chip.kind}:${chip.value}`}
              onClick={() => {
                if (chip.kind === 'author') {
                  setPerson(person === chip.value ? '' : chip.value);
                } else {
                  setChannel(channel === chip.value ? '' : chip.value);
                }
              }}
              className={`px-2.5 py-1 text-xs rounded-full border transition ${
                (chip.kind === 'author' ? person === chip.value : channel === chip.value)
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'border-border text-muted-foreground hover:bg-muted'
              }`}
            >
              ⭐ {chip.label}
            </button>
          ))}
          </div>

          </>)}

          {/* Add promise button */}
          {(tab === 'active' || tab === 'completed') && (
            <button
              onClick={() => setShowAdd(true)}
              className="ml-auto flex items-center gap-1 px-3 py-1.5 text-sm rounded-lg bg-primary text-primary-foreground hover:opacity-90 transition"
            >
              <Plus className="h-3.5 w-3.5" />
              Добавить
            </button>
          )}
        </div>
      </div>

      {/* Content — stable keys (no remount on refresh) + min-height so a loading/empty
          state can never collapse the layout and clamp the scroll to the top. */}
      <div className={`max-w-7xl mx-auto px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:pb-[calc(2rem+env(safe-area-inset-bottom))] min-h-app`}>
        {priorityAll && (
          <div key="prio" className="space-y-4">
            <MentionsSection key="pm" heading="Упоминания" reloadToken={refreshKey} search={search} channel={channel} author={person} priorityOnly hideHandled onCount={(n) => setPrio('m', n)} onChange={refresh} onPromoted={refresh} />
            <PromisesSection key="pp-a" heading="Активные обещания" reloadToken={refreshKey} status="active" search={search} channel={channel} to={person} priorityOnly onCount={(n) => setPrio('a', n)} onStatusChange={refresh} />
            <PromisesSection key="pp-s" heading="Предложения" reloadToken={refreshKey} status="suggested" search={search} channel={channel} to={person} priorityOnly onCount={(n) => setPrio('s', n)} onStatusChange={refresh} />
            {!openOnly && <PromisesSection key="pp-c" heading="Выполненные" reloadToken={refreshKey} status="completed" search={search} channel={channel} to={person} priorityOnly onCount={(n) => setPrio('c', n)} onStatusChange={refresh} />}
            {prioEmpty && (
              <p className="text-center py-12 text-muted-foreground">Нет приоритетных записей</p>
            )}
          </div>
        )}
        {!priorityAll && tab === 'mentions' && (
          <MentionsSection key="m" onChange={refresh} reloadToken={refreshKey} search={search} channel={channel} author={person} priorityOnly={priorityOnly} days={days} hideHandled={days === 0} onPromoted={refresh} />
        )}
        {tab === 'saved' && (
          <SavedSection key="sv" reloadToken={refreshKey} search={search} hideHandled onPromoted={refresh} onDeleted={refresh} />
        )}
        {!priorityAll && tab === 'active' && (
          <PromisesSection key="pa" reloadToken={refreshKey} status="active" search={search} channel={channel} to={person} priorityOnly={priorityOnly} overdueOnly={overdue} onStatusChange={refresh} />
        )}
        {!priorityAll && tab === 'suggested' && (
          <PromisesSection key="ps" reloadToken={refreshKey} status="suggested" search={search} channel={channel} to={person} priorityOnly={priorityOnly} onStatusChange={refresh} />
        )}
        {tab === 'waiting' && <WaitingSection key="pw" reloadToken={refreshKey} search={search} onChange={refresh} />}
        {!priorityAll && tab === 'completed' && (
          <PromisesSection key="pc" reloadToken={refreshKey} status="completed" search={search} channel={channel} to={person} priorityOnly={priorityOnly} onStatusChange={refresh} />
        )}
        {tab === 'jira' && (
          <JiraSection key="ji" search={search} />
        )}
        {tab === 'reports' && (
          <WeeklyReportSection key="rp" search={search} />
        )}
        {tab === 'statuses' && (
          <StatusesSection key="st" search={search} />
        )}
        {tab === 'trash' && (
          <TrashSection key="tr" reloadToken={refreshKey} search={search} onChange={refresh} />
        )}
      </div>


      </main>
      </div>

      {/* Нижняя панель вкладок (iOS), только на телефонах */}
      {moreOpen && <div className="sm:hidden fixed inset-0 z-40" onClick={() => setMoreOpen(false)} />}
      <nav className="tabbar sm:hidden" aria-label="Разделы">
        {moreOpen && (
          <div className="absolute bottom-[calc(100%+0.5rem)] right-3 z-50 w-56 rounded-2xl border border-border bg-popover p-1 shadow-lg">
            {tabs.slice(4).map((t) => (
              <button
                key={t.key}
                onClick={() => selectTab(t.key)}
                className={`flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-sm ${isCurrent(t.key) ? 'text-primary font-semibold' : 'text-foreground'}`}
              >
                {t.icon}
                <span className="flex-1 text-left">{t.label}</span>
                {t.badge ? <span className="rounded-full bg-primary px-1.5 text-xs font-bold text-primary-foreground">{t.badge}</span> : null}
              </button>
            ))}
          </div>
        )}
        <div className="flex">
          {tabs.slice(0, 4).map((t) => (
            <button
              key={t.key}
              onClick={() => selectTab(t.key)}
              className={`relative flex flex-1 flex-col items-center gap-0.5 pt-2 pb-1.5 text-[11px] font-medium ${isCurrent(t.key) ? 'text-primary' : 'text-muted-foreground'}`}
            >
              {t.icon}
              <span className="max-w-full truncate px-1">{t.key === 'jira' ? 'Jira' : t.label}</span>
              {t.badge ? <span className="absolute left-1/2 top-1 ml-2 min-w-[1rem] rounded-full bg-destructive px-1 text-[11px] font-bold leading-4 text-destructive-foreground">{t.badge}</span> : null}
            </button>
          ))}
          <button
            onClick={() => setMoreOpen((v) => !v)}
            className={`flex flex-1 flex-col items-center gap-0.5 pt-2 pb-1.5 text-[11px] font-medium ${tabs.slice(4).some((t) => isCurrent(t.key)) || moreOpen ? 'text-primary' : 'text-muted-foreground'}`}
          >
            <MoreHorizontal className="h-4 w-4" />
            <span>Ещё</span>
          </button>
        </div>
      </nav>

      {showAdd && <AddPromiseModal onClose={() => setShowAdd(false)} onCreated={refresh} />}
      {showAppearance && <AppearanceModal onClose={() => setShowAppearance(false)} />}
      {showErrors && <ErrorLogModal onClose={() => { setShowErrors(false); loadErrorCount(); }} onChanged={loadErrorCount} />}
      {showMetrics && <MetricsModal onClose={() => setShowMetrics(false)} />}
      <ErrorReporter />
      <VisitTracker />
      {showConnections && <ConnectionsModal onClose={() => setShowConnections(false)} onSaved={() => { refresh(); setSettingsVersion((v) => v + 1); }} />}
      {showSuggestRules && <SuggestRulesModal onClose={() => setShowSuggestRules(false)} />}
      {showSettings && <PrioritySettingsModal onClose={() => setShowSettings(false)} onChanged={() => { refresh(); loadRules(); }} />}
    </div>
  );
}
