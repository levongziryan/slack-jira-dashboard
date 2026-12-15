import { prisma } from '@/lib/prisma';

// Журнал ошибок системы. Запись не должна ломать основной запрос: все сбои глушатся.

const KEEP_DAYS = 30;
const KEEP_ROWS = 500;

// Маскирует токены и ключи, если они попали в текст ошибки.
export function redactSecrets(text: string): string {
  return text
    .replace(/xox[a-z]-[A-Za-z0-9-]+/g, 'xox*-***')
    .replace(/sk-ant-[A-Za-z0-9_-]+/g, 'sk-ant-***')
    .replace(/(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 ***')
    .replace(/("?(?:token|secret|password|pat|api_?key)"?\s*[:=]\s*"?)[^"\s,}&]+/gi, '$1***');
}

function toText(v: unknown, max: number): string {
  if (v == null) return '';
  let s: string;
  if (typeof v === 'string') s = v;
  else if (v instanceof Error) s = `${v.name}: ${v.message}${v.stack ? `\n${v.stack}` : ''}`;
  else {
    try { s = JSON.stringify(v); } catch { s = String(v); }
  }
  return redactSecrets(s).slice(0, max);
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  return toText(e, 500);
}

// source: короткая метка места, например "slack-refresh" или "jira/statuses".
export async function logError(userId: string | null | undefined, source: string, error: unknown, details?: unknown): Promise<void> {
  const message = toText(error instanceof Error ? error.message : error, 1000) || 'Неизвестная ошибка';
  const det = toText(details ?? (error instanceof Error ? error.stack : undefined), 4000) || null;
  console.error(`[${source}]`, message, det ?? '');
  if (!userId) return;
  try {
    await prisma.errorLog.create({ data: { userId, source: source.slice(0, 100), message, details: det } });
    // Чистка: старше 30 дней и сверх 500 последних записей.
    if (Math.random() < 0.1) {
      await prisma.errorLog.deleteMany({ where: { userId, createdAt: { lt: new Date(Date.now() - KEEP_DAYS * 86400000) } } });
      const edge = await prisma.errorLog.findMany({
        where: { userId }, orderBy: { createdAt: 'desc' }, skip: KEEP_ROWS, take: 1, select: { createdAt: true },
      });
      if (edge[0]) await prisma.errorLog.deleteMany({ where: { userId, createdAt: { lte: edge[0].createdAt } } });
    }
  } catch (e: any) {
    console.error('[error-log] не удалось записать ошибку:', e?.message ?? e);
  }
}
