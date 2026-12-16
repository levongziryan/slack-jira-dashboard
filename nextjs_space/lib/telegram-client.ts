// Telegram через API клиента (MTProto, библиотека GramJS): дашборд читает выбранные чаты от имени пользователя.
// Участники чатов этого не видят. Сеанс (строка StringSession) даёт полный доступ к аккаунту,
// поэтому хранится в UserSetting зашифрованным, как остальные секреты, и в интерфейс не отдаётся.
// Завершить сеанс можно кнопкой "Отключить" или в Telegram: Настройки -> Устройства.
// Всё из корня пакета: импорт подпутей ('telegram/sessions') давал вторую копию модуля,
// и TelegramClient отвергал сеанс ("Only StringSession and StoreSessions are supported").
import { TelegramClient, sessions } from 'telegram';
import { getUserSettings, saveUserSettings } from '@/lib/settings';

export type TgCreds = { apiId: number; apiHash: string; session: string; chats: string[] };

export async function getTgCreds(userId: string): Promise<TgCreds | null> {
  const s = await getUserSettings(userId);
  const apiId = Number(s.TELEGRAM_API_ID ?? '');
  const apiHash = (s.TELEGRAM_API_HASH ?? '').trim();
  if (!apiId || !apiHash) return null;
  const chats = [...new Set((s.TELEGRAM_CHATS ?? '').split(',').map((x) => x.trim()).filter((x) => /^-?\d{3,20}$/.test(x)))];
  return { apiId, apiHash, session: (s.TELEGRAM_SESSION ?? '').trim(), chats };
}

export function makeClient(c: { apiId: number; apiHash: string }, session: string): TelegramClient {
  const client = new TelegramClient(new sessions.StringSession(session), c.apiId, c.apiHash, {
    connectionRetries: 3,
    deviceModel: 'Slack Jira Dashboard',
    appVersion: '1.0',
  });
  client.setLogLevel('error' as Parameters<TelegramClient['setLogLevel']>[0]);
  return client;
}

export function sessionOf(client: TelegramClient): string {
  return String((client.session as InstanceType<typeof sessions.StringSession>).save());
}

// Подключиться по сохранённому сеансу, выполнить действие и закрыть соединение.
export async function withTelegram<T>(userId: string, fn: (client: TelegramClient, creds: TgCreds) => Promise<T>): Promise<T> {
  const creds = await getTgCreds(userId);
  if (!creds) throw new Error('Telegram не настроен: укажите api_id и api_hash');
  if (!creds.session) throw new Error('Вход в Telegram не выполнен');
  const client = makeClient(creds, creds.session);
  await client.connect();
  try {
    if (!(await client.checkAuthorization())) {
      // сеанс завершён в Telegram (Устройства) или отозван
      await saveUserSettings(userId, { TELEGRAM_SESSION: null });
      throw new Error('Сеанс Telegram завершён, войдите снова');
    }
    return await fn(client, creds);
  } finally {
    await client.destroy().catch(() => {});
  }
}

export function displayName(e: any): string {
  if (!e) return '';
  if (e.title) return String(e.title);
  const n = [e.firstName, e.lastName].filter(Boolean).join(' ');
  return n || (e.username ? `@${e.username}` : String(e.id ?? ''));
}

// Ссылка на сообщение: для каналов и супергрупп (публичных по юзернейму, приватных через /c/).
export function tgMessageLink(entity: any, messageId: number): string {
  if (!entity || entity.className !== 'Channel') return '';
  if (entity.username) return `https://t.me/${entity.username}/${messageId}`;
  return `https://t.me/c/${String(entity.id)}/${messageId}`;
}
