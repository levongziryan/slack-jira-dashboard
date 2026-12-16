// Правила "не предлагать из этого канала / от этого человека". Действуют внутри одного источника.
import { prisma } from '@/lib/prisma';

export type SuggestRuleLite = { type: string; value: string };
export type RuleTarget = { channelId?: string; author?: string };

export const normRuleValue = (v: string) => v.replace(/\s+/g, ' ').trim().toLowerCase();

export function isMuted(rules: SuggestRuleLite[], m: RuleTarget): boolean {
  return rules.some((r) => {
    const own = normRuleValue((r.type === 'channel' ? m.channelId : r.type === 'author' ? m.author : '') ?? '');
    return own !== '' && own === normRuleValue(r.value);
  });
}

export async function loadSuggestRules(userId: string, source: 'slack' | 'jira' | 'telegram'): Promise<SuggestRuleLite[]> {
  return prisma.suggestRule.findMany({ where: { userId, source }, select: { type: true, value: true } });
}
