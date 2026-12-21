// Обзор задач Jira за период: смена статуса, что было, что дальше. С 21.12.2026 (3.10, шаг 2) обзор задачи
// приходит из того же вызова модели, что и её статус (lib/jira-status.ts, buildStatus), отдельного прохода нет.
import { readCache, writeCache } from '@/lib/jira-cache';

const KIND = 'report';

export interface OverviewIssue { key: string; statusChange: string; activity: string; nextAction: string }
// fallback: модель не ответила, вместо пересказа последний комментарий (так было при отдельном обзоре; остаётся для старых записей).
export interface Overview { days: number; generatedAt: string; fallback: boolean; items: Record<string, OverviewIssue> }

// Прежний формат хранил задачи по проектам в sections; такие записи читаются, пока не сделан новый обзор.
export async function readOverview(userId: string): Promise<Overview | null> {
  const d = (await readCache<any>(userId, KIND))?.data;
  if (!d?.generatedAt) return null;
  const items = d.items ?? Object.fromEntries((d.sections ?? []).flatMap((s: any) => s.issues ?? []).map((i: any) => [i.key, i]));
  return { days: Number(d.days) || 7, generatedAt: d.generatedAt, fallback: !!d.fallback, items };
}

// Обзор после генерации всех статусов: заменяет прежний целиком.
export async function saveOverview(userId: string, days: number, items: OverviewIssue[]): Promise<Overview> {
  const overview: Overview = { days, generatedAt: new Date().toISOString(), fallback: false, items: Object.fromEntries(items.map((i) => [i.key, i])) };
  await writeCache(userId, KIND, overview);
  return overview;
}

// Статус одной задачи сгенерирован заново: её обзор обновляется, если период тот же или обзора ещё нет.
// При другом периоде обзор не трогаем, иначе в нём смешались бы разные периоды.
export async function mergeOverviewItem(userId: string, days: number, item: OverviewIssue): Promise<boolean> {
  const cur = await readOverview(userId);
  if (cur && (cur.days !== days || cur.fallback)) return false;
  const overview: Overview = cur ? { ...cur, items: { ...cur.items, [item.key]: item } } : { days, generatedAt: new Date().toISOString(), fallback: false, items: { [item.key]: item } };
  await writeCache(userId, KIND, overview);
  return true;
}
