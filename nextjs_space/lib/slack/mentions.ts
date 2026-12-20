// Шаг 1: упоминания владельца. Новые сохраняются, у известных обновляются приоритет и тред.
import { prisma } from '@/lib/prisma';
import { matchesRules } from '@/lib/priority';
import { hasStopWord } from '@/lib/stopwords';
import { threadTsFromPermalink } from '@/lib/slack-sync';
import { resolveSlackNames, SLACK_ID_RE } from '@/lib/slack-users';
import { slackSearchIn } from '@/lib/slack/search';
import type { SlackRefresh } from '@/lib/slack/context';

// error: поиск Slack не ответил, без него обновление не имеет смысла.
export async function collectMentions(ctx: SlackRefresh): Promise<{ upserted: number; newMentions: number; error?: string }> {
  const { uid, token, rules, stopWords } = ctx;
  const searchData = await slackSearchIn(token, `<@${ctx.slackUserId}>${ctx.afterQuery}`, ctx.allowed);
  if (!searchData.ok) return { upserted: 0, newMentions: 0, error: `Slack API: ${searchData?.error ?? 'unknown'}` };

  const matches = ((searchData?.messages?.matches ?? []) as any[]).filter((m) => !hasStopWord(m?.text, stopWords));
  // Автор: имя по Slack ID (username в поиске - это логин, а не имя человека)
  const authorNames = await resolveSlackNames(
    token,
    [...new Set(matches.map((m: any) => m?.user).filter((x: any) => typeof x === 'string' && SLACK_ID_RE.test(x)))] as string[],
  );
  const matchTsList = matches.map((m: any) => m?.ts).filter(Boolean) as string[];
  const knownMentions = await prisma.mention.findMany({ where: { userId: uid, id: { in: matchTsList } }, select: { id: true } });
  const knownMentionIds = new Set(knownMentions.map((k) => k.id));
  let newMentions = 0;
  let upserted = 0;
  for (const msg of matches) {
    const ts = msg?.ts;
    if (!ts) continue;
    const channelId = msg?.channel?.id ?? '';
    const channel = msg?.channel?.name ?? channelId;
    const author = (msg?.user && authorNames.get(msg.user)) || msg?.username || msg?.user || '';
    const permalink = msg?.permalink ?? '';
    const threadTs = msg?.thread_ts ?? threadTsFromPermalink(permalink);
    const isPriority = matchesRules({ channel, channelId, author, ts, permalink }, rules);
    await prisma.mention.upsert({
      where: { userId_id: { userId: uid, id: ts } },
      update: { priority: isPriority, threadTs },
      create: {
        userId: uid,
        id: ts,
        ts,
        datetime: new Date(parseFloat(ts) * 1000),
        channel,
        channelId,
        author,
        text: msg?.text ?? '',
        permalink,
        priority: isPriority,
        threadTs,
      },
    });
    upserted++;
    if (!knownMentionIds.has(ts)) newMentions++;
  }
  return { upserted, newMentions };
}
