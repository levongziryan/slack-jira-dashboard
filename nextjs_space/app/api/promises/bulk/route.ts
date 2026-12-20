export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { logError } from '@/lib/error-log';
import { applyPromisePatch, patchError } from '@/lib/promise-patch';

const MAX_ITEMS = 100;

// Массовые действия и их отмена. Тело: { items: [{ id, status?, rejectReason?, deadline?, deleted? }] }.
// Записи обрабатываются по очереди: Slack ограничивает частоту отметок. Сбой одной записи не мешает остальным.
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const items: any[] = Array.isArray(body?.items) ? body.items : [];
  if (items.length === 0 || items.length > MAX_ITEMS) return NextResponse.json({ error: `За один раз можно изменить от 1 до ${MAX_ITEMS} записей` }, { status: 400 });
  for (const it of items) {
    const error = typeof it?.id === 'string' ? patchError(it) : 'Неверный запрос';
    if (error) return NextResponse.json({ error }, { status: 400 });
  }

  const done: string[] = [];
  const failed: string[] = [];
  let slackFailed = 0;
  for (const { id, status, rejectReason, deadline, deleted } of items) {
    try {
      const r = await applyPromisePatch(session.user.id, id, { status, rejectReason, deadline, deleted });
      if (!r) { failed.push(id); continue; }
      done.push(id);
      if (r.slackSynced === false) slackFailed++;
    } catch (e) {
      failed.push(id);
      await logError(session.user.id, 'обещания: массовое действие', e);
    }
  }
  return NextResponse.json({ done, failed, slackFailed });
}
