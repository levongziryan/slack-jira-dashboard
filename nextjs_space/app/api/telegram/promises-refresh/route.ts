export const dynamic = 'force-dynamic';
export const maxDuration = 300;

import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { loadAnalyzedSet, markAnalyzed } from '@/lib/analyzed';
import { detectPromises } from '@/lib/promise-detect';
import { displayName, getTgCreds, tgMessageLink, withTelegram } from '@/lib/telegram-client';
import { getOwnerNames, getSuggestLevels, getSyncSince } from '@/lib/config';
import { suggestOff } from '@/lib/suggest-levels';
import { isMuted, loadSuggestRules } from '@/lib/suggest-rules';
import { logError } from '@/lib/error-log';
import { runMaybeAsJob } from '@/lib/jobs';
import { requestUserId } from '@/lib/internal-auth';

const MAX_PER_RUN = 40;
const PER_CHAT = 100;
const WINDOW_DAYS = 14;

// Обещания из выбранных чатов Telegram: мои и входящие. Сообщения начиная с даты начала загрузки Telegram,
// без даты - за последние 14 дней. Из каждого чата не больше 100 последних сообщений.
export async function POST(req: Request) {
  // сессия браузера или внутренний вызов автообновления
  const uid = await requestUserId(req);
  if (!uid) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return runMaybeAsJob(req, uid, 'telegram-promises', () => refreshTelegram(uid));
}

type Msg = { chatId: string; chatTitle: string; id: number; out: boolean; author: string; text: string; date: Date; link: string };

async function refreshTelegram(uid: string): Promise<Response> {
  try {
    const creds = await getTgCreds(uid);
    if (!creds || !creds.session) return NextResponse.json({ ok: true, available: false, suggested: 0, analyzed: 0 });
    const levels = await getSuggestLevels('telegram', uid);
    if (suggestOff(levels)) return NextResponse.json({ ok: true, available: true, disabled: true, suggested: 0, analyzed: 0 });
    // Без выбранных чатов ничего не читаем: личные переписки не должны уходить на анализ без явного выбора.
    if (creds.chats.length === 0) return NextResponse.json({ ok: false, error: 'Выберите чаты в «Подключениях» (Telegram)' }, { status: 400 });

    const twoWeeks = Date.now() - WINDOW_DAYS * 86400000;
    const since = await getSyncSince('telegram', uid);
    const fromMs = since ? since.getTime() : twoWeeks;
    const ME = (await getOwnerNames(uid)).primary || 'Я';
    const wanted = new Set(creds.chats);

    const msgs: Msg[] = await withTelegram(uid, async (client) => {
      // getDialogs заполняет кэш сущностей: без него чат по одному числовому id не найти.
      const dialogs = await client.getDialogs({ limit: 300 });
      const out: Msg[] = [];
      for (const d of dialogs) {
        const chatId = String(d.id ?? '');
        if (!wanted.has(chatId)) continue;
        const chatTitle = String(d.title || d.name || chatId);
        const list = await client.getMessages(d.inputEntity, { limit: PER_CHAT });
        for (const m of list) {
          const text = String(m.message ?? '').trim();
          if (!text || text.length < 15) continue;
          const date = new Date(Number(m.date) * 1000);
          if (date.getTime() < fromMs) continue;
          const sender: any = (m as any).sender;
          out.push({
            chatId,
            chatTitle,
            id: m.id,
            out: Boolean(m.out),
            author: m.out ? ME : displayName(sender) || chatTitle,
            text,
            date,
            link: tgMessageLink(d.entity, m.id),
          });
        }
      }
      return out;
    });

    const aid = (m: Msg) => `TG-${m.chatId}-${m.id}`;
    const seen = await loadAnalyzedSet(uid, msgs.map(aid));
    const muteRules = await loadSuggestRules(uid, 'telegram');
    const fresh = msgs
      .filter((m) => !seen.set.has(aid(m)) && !isMuted(muteRules, { channelId: m.chatId, author: m.out ? '' : m.author }))
      .sort((a, b) => b.date.getTime() - a.date.getTime())
      .slice(0, MAX_PER_RUN);
    if (fresh.length === 0) return NextResponse.json({ ok: true, available: true, suggested: 0, analyzed: 0, read: msgs.length });

    const det = await detectPromises(
      fresh.map((m, i) => ({ i, where: `Telegram: ${m.chatTitle}`, author: m.author, date: m.date.toISOString(), text: m.text.slice(0, 1200) })),
      'telegram',
      uid,
      levels,
    );
    if (det.error) {
      await logError(uid, 'telegram: анализ обещаний', det.error);
      return NextResponse.json({ ok: false, error: det.error }, { status: 502 });
    }

    let suggested = 0;
    for (const [iStr, d] of Object.entries(det.out)) {
      const m = fresh[Number(iStr)];
      if (!m) continue;
      if (d.direction === 'incoming' && m.out) continue; // входящее обещание не может быть моим сообщением
      const incoming = d.direction === 'incoming';
      const id = `${incoming ? 'TI' : 'T'}-${m.chatId}-${m.id}`;
      await prisma.promise.upsert({
        where: { userId_id: { userId: uid, id } },
        update: {},
        create: {
          userId: uid,
          id,
          ts: String(m.id),
          datetime: m.date,
          channel: m.chatTitle,
          channelId: m.chatId,
          toWhom: incoming ? 'мне' : d.who || m.chatTitle,
          author: m.out ? '' : m.author,
          action: d.action,
          why: d.why,
          condition: d.condition,
          deadline: d.deadline,
          status: 'suggested',
          sourceText: m.text.slice(0, 600),
          permalink: m.link,
          priority: false,
          note: `Авто-определение (Telegram${incoming ? ', входящее' : ''}), уверенность ${(d.confidence * 100).toFixed(0)}%`,
        },
      });
      suggested++;
    }
    await markAnalyzed(uid, fresh.filter((_, i) => det.okIdx.has(i)).map(aid));
    return NextResponse.json({ ok: true, available: true, suggested, analyzed: fresh.length, read: msgs.length });
  } catch (e: any) {
    await logError(uid, 'telegram: обещания', e);
    return NextResponse.json({ ok: false, error: String(e?.message ?? e).slice(0, 300) }, { status: 500 });
  }
}
