export const dynamic = 'force-dynamic';
export const maxDuration = 300;

import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import { loadAnalyzedSet, markAnalyzed } from '@/lib/analyzed';
import { detectPromises } from '@/lib/promise-detect';
import { getTelegramConfig, messageLink } from '@/lib/telegram';
import { logError } from '@/lib/error-log';
import { runMaybeAsJob } from '@/lib/jobs';

const MAX_PER_RUN = 40;
const WINDOW_DAYS = 14;
const ME = 'Левон Гзирян';

// Обещания из сообщений Telegram (выбранные чаты, последние 14 дней): мои и входящие.
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const uid = session.user.id;
  return runMaybeAsJob(req, uid, 'telegram-promises', () => refreshTelegram(uid));
}

async function refreshTelegram(uid: string): Promise<Response> {
  try {
    const cfg = await getTelegramConfig(uid);
    if (!cfg) return NextResponse.json({ ok: true, available: false, suggested: 0, analyzed: 0 });

    const since = new Date(Date.now() - WINDOW_DAYS * 86400000);
    const msgs = await prisma.telegramMessage.findMany({
      where: { userId: uid, date: { gte: since }, ...(cfg.chats.length ? { chatId: { in: cfg.chats } } : {}) },
      orderBy: { date: 'desc' },
      take: 400,
    });
    const aid = (m: { chatId: string; messageId: number }) => `TG-${m.chatId}-${m.messageId}`;
    const seen = await loadAnalyzedSet(uid, msgs.map(aid));
    const fresh = msgs.filter((m) => !seen.set.has(aid(m)) && m.text.trim().length >= 15).slice(0, MAX_PER_RUN);
    const received = await prisma.telegramMessage.count({ where: { userId: uid } });
    if (fresh.length === 0) return NextResponse.json({ ok: true, available: true, suggested: 0, analyzed: 0, received });

    const isMine = (fromId: string) => !!cfg.myId && fromId === cfg.myId;
    const det = await detectPromises(
      fresh.map((m, i) => ({
        i,
        where: `Telegram: ${m.chatTitle || m.chatId}`,
        author: isMine(m.fromId) ? ME : m.fromName,
        date: m.date.toISOString(),
        text: m.text.slice(0, 1200),
      })),
      'telegram',
      uid,
    );
    if (det.error) {
      await logError(uid, 'telegram: анализ обещаний', det.error);
      return NextResponse.json({ ok: false, error: det.error }, { status: 502 });
    }

    let suggested = 0;
    for (const [iStr, d] of Object.entries(det.out)) {
      const m = fresh[Number(iStr)];
      if (!m) continue;
      // Входящее обещание не может быть написано мной.
      if (d.direction === 'incoming' && isMine(m.fromId)) continue;
      const incoming = d.direction === 'incoming';
      const id = `${incoming ? 'TI' : 'T'}-${m.chatId}-${m.messageId}`;
      await prisma.promise.upsert({
        where: { userId_id: { userId: uid, id } },
        update: {},
        create: {
          userId: uid,
          id,
          ts: String(m.messageId),
          datetime: m.date,
          channel: m.chatTitle || m.chatId,
          channelId: m.chatId,
          toWhom: incoming ? 'мне' : d.who || m.chatTitle,
          action: d.action,
          condition: d.condition,
          deadline: d.deadline,
          status: 'suggested',
          sourceText: m.text.slice(0, 600),
          permalink: messageLink(m.chatId, m.chatUsername, m.messageId),
          priority: false,
          note: `Авто-определение (Telegram${incoming ? ', входящее' : ''}), уверенность ${(d.confidence * 100).toFixed(0)}%`,
        },
      });
      suggested++;
    }
    await markAnalyzed(uid, fresh.filter((_, i) => det.okIdx.has(i)).map(aid));
    return NextResponse.json({ ok: true, available: true, suggested, analyzed: fresh.length, received });
  } catch (e: any) {
    await logError(uid, 'telegram: обещания', e);
    return NextResponse.json({ ok: false, error: String(e?.message ?? e).slice(0, 300) }, { status: 500 });
  }
}
