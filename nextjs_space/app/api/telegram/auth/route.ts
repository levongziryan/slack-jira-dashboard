export const dynamic = 'force-dynamic';
export const maxDuration = 60;

import { NextResponse } from 'next/server';
import { Api } from 'telegram';
import { auth } from '@/auth';
import { saveUserSettings } from '@/lib/settings';
import { displayName, getTgCreds, makeClient, sessionOf, withTelegram } from '@/lib/telegram-client';
import { logError } from '@/lib/error-log';

// Вход в Telegram под аккаунтом пользователя: номер -> код из Telegram -> облачный пароль (если включён).
// Промежуточный сеанс (до ввода кода) хранится в памяти процесса 10 минут и в базу не попадает.
type Pending = { phone: string; phoneCodeHash: string; session: string; at: number };
const g = globalThis as unknown as { __tgPending?: Map<string, Pending> };
const pending: Map<string, Pending> = g.__tgPending ?? (g.__tgPending = new Map());
const PENDING_MS = 10 * 60 * 1000;

const errText = (e: any) => String(e?.errorMessage ?? e?.message ?? e).slice(0, 200);
const HUMAN: Record<string, string> = {
  PHONE_NUMBER_INVALID: 'Неверный номер телефона',
  PHONE_CODE_INVALID: 'Неверный код',
  PHONE_CODE_EXPIRED: 'Код устарел, запросите новый',
  PASSWORD_HASH_INVALID: 'Неверный облачный пароль',
  PASSWORD_EMPTY: 'Введите облачный пароль',
  AUTH_USER_CANCEL: 'Вход прерван, попробуйте ещё раз',
  SESSION_PASSWORD_NEEDED: 'Нужен облачный пароль Telegram',
  FLOOD_WAIT: 'Слишком много попыток, подождите и повторите',
  API_ID_INVALID: 'Неверные api_id или api_hash',
};
const human = (e: any) => {
  const t = errText(e);
  const k = Object.keys(HUMAN).find((x) => t.includes(x));
  return k ? HUMAN[k] : t;
};

// Состояние подключения.
export async function GET() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const uid = session.user.id;
  const creds = await getTgCreds(uid);
  if (!creds) return NextResponse.json({ configured: false, connected: false });
  if (!creds.session) return NextResponse.json({ configured: true, connected: false, waitingCode: pending.has(uid) });
  try {
    const me = await withTelegram(uid, (c) => c.getMe());
    return NextResponse.json({ configured: true, connected: true, name: displayName(me), username: (me as any)?.username ?? '' });
  } catch (e: any) {
    return NextResponse.json({ configured: true, connected: false, error: human(e) });
  }
}

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const uid = session.user.id;
  const body = await request.json().catch(() => ({}));
  const creds = await getTgCreds(uid);
  if (!creds) return NextResponse.json({ error: 'Сначала сохраните api_id и api_hash' }, { status: 400 });

  // 1. Отправка кода
  if (body?.step === 'send') {
    const phone = String(body?.phone ?? '').replace(/[^\d+]/g, '');
    if (!/^\+?\d{8,15}$/.test(phone)) return NextResponse.json({ error: 'Номер в формате +375XXXXXXXXX' }, { status: 400 });
    const client = makeClient(creds, '');
    try {
      await client.connect();
      const r = await client.sendCode({ apiId: creds.apiId, apiHash: creds.apiHash }, phone);
      pending.set(uid, { phone, phoneCodeHash: r.phoneCodeHash, session: sessionOf(client), at: Date.now() });
      return NextResponse.json({ ok: true, viaApp: r.isCodeViaApp });
    } catch (e: any) {
      await logError(uid, 'telegram: вход (отправка кода)', errText(e));
      return NextResponse.json({ error: human(e) }, { status: 400 });
    } finally {
      await client.destroy().catch(() => {});
    }
  }

  const p = pending.get(uid);
  if (!p || Date.now() - p.at > PENDING_MS) {
    pending.delete(uid);
    return NextResponse.json({ error: 'Запросите код заново' }, { status: 400 });
  }

  // 2. Код из Telegram
  if (body?.step === 'code') {
    const code = String(body?.code ?? '').replace(/\D/g, '');
    if (!code) return NextResponse.json({ error: 'Введите код' }, { status: 400 });
    const client = makeClient(creds, p.session);
    try {
      await client.connect();
      try {
        await client.invoke(new Api.auth.SignIn({ phoneNumber: p.phone, phoneCodeHash: p.phoneCodeHash, phoneCode: code }));
      } catch (e: any) {
        if (errText(e).includes('SESSION_PASSWORD_NEEDED')) {
          p.session = sessionOf(client);
          p.at = Date.now();
          return NextResponse.json({ ok: true, needPassword: true });
        }
        throw e;
      }
      await saveUserSettings(uid, { TELEGRAM_SESSION: sessionOf(client) });
      pending.delete(uid);
      return NextResponse.json({ ok: true, connected: true });
    } catch (e: any) {
      await logError(uid, 'telegram: вход (код)', errText(e));
      return NextResponse.json({ error: human(e) }, { status: 400 });
    } finally {
      await client.destroy().catch(() => {});
    }
  }

  // 3. Облачный пароль (двухэтапная проверка)
  if (body?.step === 'password') {
    const password = String(body?.password ?? '');
    if (!password) return NextResponse.json({ error: 'Введите облачный пароль' }, { status: 400 });
    const client = makeClient(creds, p.session);
    try {
      await client.connect();
      // GramJS при ошибке вызывает onError, а после true бросает AUTH_USER_CANCEL:
      // показываем исходную ошибку (например, PASSWORD_HASH_INVALID), а не отмену.
      const failure: { err: unknown } = { err: null };
      try {
        await client.signInWithPassword(
          { apiId: creds.apiId, apiHash: creds.apiHash },
          { password: async () => password, onError: async (err) => { failure.err = err; return true; } },
        );
      } catch (e) {
        throw failure.err ?? e;
      }
      if (failure.err) throw failure.err;
      await saveUserSettings(uid, { TELEGRAM_SESSION: sessionOf(client) });
      pending.delete(uid);
      return NextResponse.json({ ok: true, connected: true });
    } catch (e: any) {
      await logError(uid, 'telegram: вход (пароль)', errText(e));
      return NextResponse.json({ error: human(e) }, { status: 400 });
    } finally {
      await client.destroy().catch(() => {});
    }
  }

  return NextResponse.json({ error: 'Неизвестный шаг' }, { status: 400 });
}

// Выход: сеанс завершается в Telegram и удаляется из настроек.
export async function DELETE() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const uid = session.user.id;
  pending.delete(uid);
  try {
    await withTelegram(uid, (c) => c.invoke(new Api.auth.LogOut()));
  } catch {
    // сеанса уже нет: просто удаляем строку
  }
  await saveUserSettings(uid, { TELEGRAM_SESSION: null });
  return NextResponse.json({ ok: true });
}
