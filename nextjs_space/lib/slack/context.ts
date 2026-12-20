// Общие данные одного обновления Slack: кто, чем и с какими настройками. Читаются один раз и передаются шагам.
import { prisma } from '@/lib/prisma';
import { getSlackChannels, getStopWords, getSyncSince, getSuggestLevels } from '@/lib/config';
import type { Rule } from '@/lib/priority';
import type { SuggestLevels } from '@/lib/suggest-levels';
import { loadSuggestRules, type SuggestRuleLite } from '@/lib/suggest-rules';

export type SlackRefresh = {
  uid: string;             // пользователь дашборда
  token: string;
  slackUserId: string;     // он же в Slack
  allowed: Set<string>;    // выбранные каналы, пусто: все
  syncSince: Date | null;  // дата начала загрузки
  afterQuery: string;      // она же для поиска Slack
  levels: SuggestLevels;
  muteRules: SuggestRuleLite[];
  rules: Rule[];           // правила приоритета
  stopWords: string[];
};

export async function loadSlackRefresh(uid: string, token: string, slackUserId: string): Promise<SlackRefresh> {
  const syncSince = await getSyncSince('slack', uid);
  return {
    uid,
    token,
    slackUserId,
    allowed: new Set(await getSlackChannels(uid)),
    syncSince,
    // after: исключает сам день, поэтому берётся день до даты начала
    afterQuery: syncSince ? ` after:${new Date(syncSince.getTime() - 86400000).toISOString().slice(0, 10)}` : '',
    levels: await getSuggestLevels('slack', uid),
    muteRules: await loadSuggestRules(uid, 'slack'),
    rules: await prisma.priorityRule.findMany({ where: { userId: uid }, select: { type: true, value: true } }),
    stopWords: await getStopWords(uid),
  };
}
