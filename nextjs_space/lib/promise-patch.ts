// Изменение обещания: одна логика для карточки, массовых действий и отмены.
import { prisma } from '@/lib/prisma';
import { getOwnerConnectorToken } from '@/lib/owner-connector';
import { setSlackReaction } from '@/lib/slack-sync';
import { promiseSource } from '@/lib/promise-source';
import { HIDDEN_STATUSES } from '@/lib/questions';

const STATUSES = ['suggested', 'active', 'completed', 'rejected', 'hidden']; // hidden: отмена «Вернуть» из «Скрытого»
const REASONS = ['', 'not_promise', 'not_relevant'];
const TEXT_FIELDS = ['action', 'toWhom', 'condition', 'deadline', 'permalink', 'note', 'jiraKey'] as const;

// Ошибка в данных запроса или null.
export function patchError(body: any): string | null {
  if (body?.status !== undefined && !STATUSES.includes(body.status)) return 'Неверный статус';
  if (body?.rejectReason !== undefined && !REASONS.includes(body.rejectReason)) return 'Неверная причина отклонения';
  if (body?.deadline && !/^\d{4}-\d{2}-\d{2}$/.test(String(body.deadline))) return 'Неверный срок';
  if (body?.jiraKey && !/^[A-Z][A-Z0-9_]{1,19}-\d{1,9}$/.test(String(body.jiraKey))) return 'Неверный ключ задачи Jira, нужен вид ABC-123';
  return null;
}

// slackSynced: ✅ в Slack поставлен или снят; null: Slack не трогали. Нет обещания: null вместо результата.
export async function applyPromisePatch(uid: string, id: string, body: any) {
  const key = { userId_id: { userId: uid, id } };
  const existing = await prisma.promise.findUnique({ where: key });
  if (!existing) return null;

  // Отмена «Вернуть»: запись снова скрыта с прежним статусом. Уже разобранную не трогаем.
  if (body.status === 'hidden') {
    if (existing.status !== 'suggested' || !existing.restoredFrom) return { ...existing, slackSynced: null };
    return { ...(await prisma.promise.update({ where: key, data: { status: existing.restoredFrom, restoredFrom: '' } })), slackSynced: null };
  }

  const data: any = {};
  // Удаление в корзину и возврат Slack не касаются.
  if (body.deleted !== undefined) {
    data.deleted = !!body.deleted;
    data.deletedAt = data.deleted ? new Date() : null;
  }
  if (body.status !== undefined) {
    data.status = body.status;
    // «Вернуть» из «Скрытого»: отметка нужна для замера правил, createdAt - день предложения
    if (HIDDEN_STATUSES.includes(existing.status)) { data.restoredFrom = existing.status; data.createdAt = new Date(); }
    // причина хранится только у отклонённых
    data.rejectReason = body.status === 'rejected' ? body.rejectReason ?? '' : '';
  }
  for (const f of TEXT_FIELDS) if (body[f] !== undefined) data[f] = body[f];
  if (body.priority !== undefined) data.priority = body.priority;

  let slackSynced: boolean | null = null;
  const completed = body.status === 'completed';
  // Возврат в предложения снимает ✅, только если обещание было закрыто: это отмена "Уже сделано".
  if (completed || body.status === 'active' || (body.status === 'suggested' && existing.status === 'completed')) {
    data.completedSource = completed ? 'manual' : null;
    if (promiseSource(existing) === 'slack' && existing.channelId && existing.ts) {
      try {
        const token = await getOwnerConnectorToken({ service: 'SLACK' }, uid);
        slackSynced = await setSlackReaction(token, existing.channelId, existing.ts, 'white_check_mark', completed);
      } catch { slackSynced = false; }
    }
  }

  const promise = await prisma.promise.update({ where: key, data });
  return { ...promise, slackSynced };
}
