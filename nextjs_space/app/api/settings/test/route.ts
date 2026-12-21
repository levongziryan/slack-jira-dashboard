export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { getJiraConfig, getSheetsConfig, getSlackToken } from '@/lib/config';
import { jiraFetch } from '@/lib/jira';
import { llmChatCompletion, llmConfigured } from '@/lib/llm';
import { displayName, getTgCreds, withTelegram } from '@/lib/telegram-client';
import { sendDigest } from '@/lib/digest-send';
import { getLlmConfig } from '@/lib/config';

// Проверка подключения. Значения токенов в ответ не попадают.
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const uid = session.user.id;
  const { service } = (await request.json().catch(() => ({}))) as { service?: string };

  try {
    if (service === 'slack') {
      const token = await getSlackToken(uid);
      if (!token) return NextResponse.json({ ok: false, detail: 'Токен не задан' });
      const d = await fetch('https://slack.com/api/auth.test', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      }).then((r) => r.json());
      return NextResponse.json(d?.ok ? { ok: true, detail: `${d.team ?? ''} · ${d.user ?? ''}`.trim() } : { ok: false, detail: String(d?.error ?? 'ошибка') });
    }
    if (service === 'jira') {
      if (!(await getJiraConfig(uid))) return NextResponse.json({ ok: false, detail: 'Адрес или токен не заданы' });
      const me = await jiraFetch('/rest/api/2/myself', uid);
      return NextResponse.json({ ok: true, detail: String(me?.displayName ?? me?.name ?? '') });
    }
    if (service === 'llm') {
      if (!(await llmConfigured(uid))) return NextResponse.json({ ok: false, detail: 'Ключ не задан' });
      // Проверяются обе модели: для обещаний и (если задана) для статусов и отчёта.
      const cfgDefault = await getLlmConfig(uid);
      const cfgReports = await getLlmConfig(uid, 'reports');
      const models = [...new Set([cfgDefault?.model, cfgReports?.model].filter(Boolean))] as string[];
      for (const [i, purpose] of (['default', 'reports'] as const).entries()) {
        if (i === 1 && models.length < 2) break;
        const res = await llmChatCompletion({ messages: [{ role: 'user', content: 'ok' }], max_tokens: 8 }, uid, 'test', purpose);
        if (!res.ok) {
          const d: any = await res.json().catch(() => null);
          return NextResponse.json({ ok: false, detail: `${models[i]}: HTTP ${res.status}: ${String(d?.error?.message ?? '').slice(0, 140)}` });
        }
      }
      return NextResponse.json({ ok: true, detail: `ключ принят, модели: ${models.join(', ')}` });
    }
    if (service === 'sheets') {
      const c = await getSheetsConfig(uid);
      if (!c) return NextResponse.json({ ok: false, detail: 'Адрес или секрет не заданы' });
      // Пустой запрос с неверным секретом: проверяем только доступность скрипта, в таблицу ничего не пишется.
      const d: any = await fetch(c.url, { method: 'POST', body: JSON.stringify({ token: '', tab: '', rows: [] }), cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(20_000) }).then((r) => r.json()).catch(() => null);
      return NextResponse.json(d && d.error === 'forbidden' ? { ok: true, detail: 'скрипт отвечает' } : { ok: false, detail: 'скрипт не отвечает: проверьте адрес и доступ "у всех"' });
    }
    if (service === 'telegram') {
      const c = await getTgCreds(uid);
      if (!c) return NextResponse.json({ ok: false, detail: 'api_id или api_hash не заданы' });
      if (!c.session) return NextResponse.json({ ok: false, detail: 'вход в Telegram не выполнен' });
      const me = await withTelegram(uid, (client) => client.getMe());
      return NextResponse.json({ ok: true, detail: `${displayName(me)}, чатов выбрано: ${c.chats.length}` });
    }
    if (service === 'digest') {
      const c = await getTgCreds(uid);
      if (!c?.session) return NextResponse.json({ ok: false, detail: 'дайджест отправляется в Telegram: сначала войдите в Telegram' });
      await sendDigest(uid, { force: true });
      return NextResponse.json({ ok: true, detail: 'отправлено в «Избранное» Telegram' });
    }
    return NextResponse.json({ error: 'Неизвестный сервис' }, { status: 400 });
  } catch (e: any) {
    return NextResponse.json({ ok: false, detail: String(e?.message ?? e).slice(0, 200) });
  }
}
