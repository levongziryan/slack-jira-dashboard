// Источник обещания для показа вместо служебного id.
// Id кодирует источник префиксом: J-/JI- Jira, T-/TI- Telegram, S-/SI-/PB-/PM- Slack, P- добавлено вручную.
// Старые P- из прежней системы ссылаются на Slack (permalink slack.com) и показываются как Slack.
export type PromiseSource = 'manual' | 'slack' | 'jira' | 'telegram';

export function promiseSource(p: { id: string; permalink?: string | null }): PromiseSource {
  const id = p.id ?? '';
  if (id.startsWith('J')) return 'jira';
  if (id.startsWith('T')) return 'telegram';
  if (id.startsWith('P-') && !/slack\.com/.test(p.permalink ?? '')) return 'manual';
  return 'slack';
}

export const SOURCE_LABEL: Record<PromiseSource, string> = {
  manual: 'Вручную',
  slack: 'Slack',
  jira: 'Jira',
  telegram: 'Telegram',
};

export const SOURCE_CLASS: Record<PromiseSource, string> = {
  manual: 'bg-violet-500/15 text-violet-600 dark:text-violet-400',
  slack: 'bg-muted text-muted-foreground',
  jira: 'bg-blue-500/15 text-blue-600 dark:text-blue-400',
  telegram: 'bg-sky-500/15 text-sky-600 dark:text-sky-400',
};

export const isIncoming = (id: string) => id.startsWith('JI-') || id.startsWith('SI-') || id.startsWith('TI-');
