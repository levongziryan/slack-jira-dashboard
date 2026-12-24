// Решение по придержанным вопросам и «делам на сейчас»: ответили или сделано - скрыть, иначе после паузы предложить.
import { prisma } from '@/lib/prisma';
import { isMuted, type SuggestRuleLite } from '@/lib/suggest-rules';

export type Held = { id: string; ask: boolean; ts: string; channelId: string; threadTs: string | null; datetime: Date; sourceText: string };

export const heldQuestions = (userId: string, prefix: 'S-' | 'T-', take = 200): Promise<Held[]> => prisma.promise.findMany({
  where: { userId, status: 'held', deleted: false, id: { startsWith: prefix } },
  orderBy: { datetime: 'asc' }, take,
  select: { id: true, ask: true, ts: true, channelId: true, threadTs: true, datetime: true, sourceText: true },
});

export async function settleQuestion(userId: string, q: Held, answered: boolean, rules: SuggestRuleLite[]): Promise<'answered' | 'suggested' | 'muted'> {
  const where = { userId_id: { userId, id: q.id } };
  if (answered) { await prisma.promise.update({ where, data: { status: 'answered' } }); return 'answered'; }
  // правило «Не предлагать» могли добавить, пока вопрос ждал
  if (isMuted(rules, { channelId: q.channelId })) {
    await prisma.promise.update({ where, data: { status: 'rejected', rejectReason: 'rule' } });
    return 'muted';
  }
  // createdAt - день предложения: по нему считаются метрики и новые предложения в дайджесте
  await prisma.promise.update({ where, data: { status: 'suggested', createdAt: new Date() } });
  return 'suggested';
}
