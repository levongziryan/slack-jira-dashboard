// Telegram через Bot API (без внешних библиотек).
// Бот добавляется в нужные групповые чаты; сообщения приходят на webhook и сохраняются в TelegramMessage.
// Ограничения Bot API: бот не читает личные переписки пользователя с другими людьми и видит только
// сообщения, пришедшие после его добавления в чат. Чтобы бот видел все сообщения группы,
// у него в @BotFather должен быть выключен режим приватности (/setprivacy -> Disable) или он должен быть админом.
import { createHmac } from 'crypto';
import { appBaseUrl, appSecret } from '@/lib/config';
import { getUserSettings } from '@/lib/settings';

export type TelegramConfig = { token: string; myId: string; chats: string[] };

export async function getTelegramConfig(userId: string): Promise<TelegramConfig | null> {
  const s = await getUserSettings(userId);
  const token = (s.TELEGRAM_BOT_TOKEN ?? '').trim();
  if (!token) return null;
  const chats = [...new Set((s.TELEGRAM_CHATS ?? '').split(',').map((x) => x.trim()).filter((x) => /^-?\d{3,20}$/.test(x)))];
  return { token, myId: (s.TELEGRAM_MY_ID ?? '').trim(), chats };
}

export async function tgApi(token: string, method: string, body?: Record<string, unknown>): Promise<any> {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  return res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
}

// Секрет webhook для пользователя: Telegram присылает его в заголовке X-Telegram-Bot-Api-Secret-Token.
export function webhookSecret(userId: string): string {
  return createHmac('sha256', appSecret()).update(`telegram-webhook:${userId}`).digest('hex').slice(0, 48);
}

export function webhookUrl(userId: string): string {
  return `${appBaseUrl()}/api/telegram/webhook?u=${encodeURIComponent(userId)}`;
}

export async function connectWebhook(userId: string, token: string): Promise<{ ok: boolean; bot?: string; error?: string }> {
  const me = await tgApi(token, 'getMe');
  if (!me?.ok) return { ok: false, error: `Бот не отвечает: ${me?.description ?? 'неверный токен'}` };
  const r = await tgApi(token, 'setWebhook', {
    url: webhookUrl(userId),
    secret_token: webhookSecret(userId),
    allowed_updates: ['message', 'edited_message'],
    drop_pending_updates: false,
  });
  if (!r?.ok) return { ok: false, error: `Webhook не установлен: ${r?.description ?? 'ошибка'}` };
  return { ok: true, bot: me.result?.username ? `@${me.result.username}` : String(me.result?.first_name ?? '') };
}

// Ссылка на сообщение: только для супергрупп и каналов (у обычных групп ссылок на сообщения нет).
export function messageLink(chatId: string, chatUsername: string, messageId: number): string {
  if (chatUsername) return `https://t.me/${chatUsername}/${messageId}`;
  if (chatId.startsWith('-100')) return `https://t.me/c/${chatId.slice(4)}/${messageId}`;
  return '';
}

export function personName(u: any): string {
  return [u?.first_name, u?.last_name].filter(Boolean).join(' ') || (u?.username ? `@${u.username}` : String(u?.id ?? ''));
}
