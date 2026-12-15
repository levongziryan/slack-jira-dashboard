export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { prisma } from '@/lib/prisma';
import { personName, webhookSecret } from '@/lib/telegram';

// Webhook Telegram: сюда бот присылает сообщения из чатов, куда он добавлен.
// Пользователь определяется параметром u, подлинность - секретом в заголовке (HMAC от id пользователя).
// Отвечаем 200 всегда, кроме неверного секрета: иначе Telegram будет повторять доставку.
function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function POST(request: Request) {
  const uid = new URL(request.url).searchParams.get('u') ?? '';
  const got = request.headers.get('x-telegram-bot-api-secret-token') ?? '';
  if (!uid || !got || !sameSecret(got, webhookSecret(uid))) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }

  const update: any = await request.json().catch(() => null);
  const msg = update?.message ?? update?.edited_message;
  const text: string = String(msg?.text ?? msg?.caption ?? '').trim();
  if (!msg?.chat?.id || !msg?.message_id || !text) return NextResponse.json({ ok: true });

  const chatId = String(msg.chat.id);
  const data = {
    chatTitle: String(msg.chat.title ?? personName(msg.chat)).slice(0, 200),
    chatType: String(msg.chat.type ?? ''),
    chatUsername: String(msg.chat.username ?? ''),
    fromId: String(msg.from?.id ?? ''),
    fromName: personName(msg.from).slice(0, 200),
    text: text.slice(0, 4000),
    date: new Date(Number(msg.date ?? Date.now() / 1000) * 1000),
  };
  try {
    await prisma.telegramMessage.upsert({
      where: { userId_chatId_messageId: { userId: uid, chatId, messageId: Number(msg.message_id) } },
      update: { text: data.text, chatTitle: data.chatTitle },
      create: { userId: uid, chatId, messageId: Number(msg.message_id), ...data },
    });
  } catch (e: any) {
    // пользователь удалён или база недоступна: Telegram повторять не нужно
    console.error('[telegram/webhook]', e?.message ?? e);
  }
  return NextResponse.json({ ok: true });
}
