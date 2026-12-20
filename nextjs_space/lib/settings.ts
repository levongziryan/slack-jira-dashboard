import { prisma } from '@/lib/prisma';
import { encryptText, decryptText } from '@/lib/crypto';
import { DEFAULT_TZ, TIME_PATTERN } from '@/lib/schedule';
import { SUGGEST_PATTERN } from '@/lib/suggest-levels';

// Настройки интеграций пользователя. Секретные значения хранятся зашифрованными и в интерфейс
// отдаются только в виде "set + последние 4 символа".
// У настроек SUGGEST_* в hint хранится значение по умолчанию (его же показывает форма).
export const SETTING_DEFS = {
  OWNER_NAME: { secret: false, service: 'profile', label: 'Ваше имя и фамилия (варианты написания через запятую, первый основной)', pattern: /^[\p{L} .,'-]{2,200}$/u, hint: 'Иван Петров, Ivan Petrov' },
  PROMISE_DEFINITION: { secret: false, service: 'profile', label: 'Что для меня обещание (уточнение для модели)', pattern: /^[\s\S]{1,2000}$/, hint: 'Например: считать обещанием, если я назвал срок или результат ждёт заказчик. Не считать договорённости о созвонах.' },
  SCHEDULE_TZ: { secret: false, service: 'schedule', label: 'Часовой пояс', pattern: /^[A-Za-z0-9_+-]+(\/[A-Za-z0-9_+-]+){0,2}$/, hint: DEFAULT_TZ },
  SCHEDULE_DAYS: { secret: false, service: 'schedule', label: 'Рабочие дни', pattern: /^[1-7](,[1-7]){0,6}$/, hint: 'каждый день' },
  SCHEDULE_FROM: { secret: false, service: 'schedule', label: 'Обновлять с', pattern: TIME_PATTERN, hint: '00:00' },
  SCHEDULE_TO: { secret: false, service: 'schedule', label: 'Обновлять до', pattern: TIME_PATTERN, hint: '24:00' },
  SCHEDULE_TIMES: { secret: false, service: 'schedule', label: 'Точное время обновления', pattern: /^([01]\d|2[0-3]):[0-5]\d(,([01]\d|2[0-3]):[0-5]\d){0,11}$/, hint: '' },
  SLACK_USER_TOKEN: { secret: true, service: 'slack', label: 'Slack User OAuth Token', pattern: /^xoxp-[A-Za-z0-9-]{10,}$/, hint: 'xoxp-...' },
  SLACK_CHANNELS: { secret: false, service: 'slack', label: 'Каналы для мониторинга (пусто: все)', pattern: /^[CGDM][A-Z0-9]{6,}(\s*,\s*[CGDM][A-Z0-9]{6,})*$/i, hint: 'выберите из списка' },
  SLACK_STOP_WORDS: { secret: false, service: 'slack', label: 'Стоп-слова: сообщения с ними не учитываются при поиске ожиданий (через запятую)', pattern: /^[\s\S]{1,2000}$/, hint: 'например: дайджест, ежедневный отчёт' },
  AUTO_REFRESH_SLACK: { secret: false, service: 'slack', label: 'Автообновление Slack', pattern: /^(0|15|30|60|120|240|times)$/, hint: 'выкл' },
  SUGGEST_SLACK_MINE: { secret: false, service: 'slack', label: 'Предложения: мои обещания в Slack', pattern: SUGGEST_PATTERN, hint: '60' },
  SUGGEST_SLACK_INCOMING: { secret: false, service: 'slack', label: 'Предложения: что обещали мне в Slack', pattern: SUGGEST_PATTERN, hint: '60' },
  SLACK_SYNC_SINCE: { secret: false, service: 'slack', label: 'Загружать данные Slack начиная с даты (пусто: без ограничения)', pattern: /^\d{4}-\d{2}-\d{2}$/, hint: 'ГГГГ-ММ-ДД' },
  ANTHROPIC_API_KEY: { secret: true, service: 'llm', label: 'Anthropic API key', pattern: /^sk-ant-[A-Za-z0-9_-]{10,}$/, hint: 'sk-ant-...' },
  LLM_MODEL: { secret: false, service: 'llm', label: 'Модель для обещаний и разбора сообщений', pattern: /^[A-Za-z0-9._-]{3,80}$/, hint: 'claude-haiku-5-5' },
  LLM_MODEL_REPORTS: { secret: false, service: 'llm', label: 'Модель для статусов и отчёта (пусто: та же, что выше)', pattern: /^[A-Za-z0-9._-]{3,80}$/, hint: 'claude-sonnet-5-5' },
  JIRA_BASE_URL: { secret: false, service: 'jira', label: 'Адрес Jira', pattern: /^https?:\/\/[^\s]+$/, hint: 'https://jira.example.com' },
  JIRA_PAT: { secret: true, service: 'jira', label: 'Jira Personal Access Token', pattern: /^[^\s]{8,300}$/, hint: '' },
  AUTO_REFRESH_JIRA: { secret: false, service: 'jira', label: 'Автообновление Jira (обещания и задачи)', pattern: /^(0|15|30|60|120|240|times)$/, hint: 'выкл' },
  SUGGEST_JIRA_MINE: { secret: false, service: 'jira', label: 'Предложения: мои обещания в Jira', pattern: SUGGEST_PATTERN, hint: 'off' },
  SUGGEST_JIRA_INCOMING: { secret: false, service: 'jira', label: 'Предложения: что обещали мне в Jira', pattern: SUGGEST_PATTERN, hint: 'off' },
  JIRA_SYNC_SINCE: { secret: false, service: 'jira', label: 'Загружать данные Jira начиная с даты (пусто: без ограничения)', pattern: /^\d{4}-\d{2}-\d{2}$/, hint: 'ГГГГ-ММ-ДД' },
  JIRA_TASKS_PROJECTS: { secret: false, service: 'jira', label: 'Проекты для вкладки "Задачи Jira" (ключи через запятую)', pattern: /^[A-Z][A-Z0-9_]{1,19}(\s*,\s*[A-Z][A-Z0-9_]{1,19})*$/i, hint: 'ABC, XYZ (пусто: все проекты)' },
  JIRA_REPORT_PROJECTS: { secret: false, service: 'jira', label: 'Проекты для вкладки "Отчет Jira" (ключи через запятую)', pattern: /^[A-Z][A-Z0-9_]{1,19}(\s*,\s*[A-Z][A-Z0-9_]{1,19})*$/i, hint: 'ABC, XYZ (пусто: все проекты)' },
  JIRA_STATUS_PROJECTS: { secret: false, service: 'jira', label: 'Проекты для вкладки "Статусы" (ключи через запятую)', pattern: /^[A-Z][A-Z0-9_]{1,19}(\s*,\s*[A-Z][A-Z0-9_]{1,19})*$/i, hint: 'ABC, XYZ (пусто: все проекты)' },
  TELEGRAM_API_ID: { secret: false, service: 'telegram', label: 'api_id (my.telegram.org, раздел API development tools)', pattern: /^\d{3,12}$/, hint: '1234567' },
  TELEGRAM_API_HASH: { secret: true, service: 'telegram', label: 'api_hash (оттуда же)', pattern: /^[0-9a-f]{32}$/, hint: '32 символа' },
  TELEGRAM_SESSION: { secret: true, service: 'telegram', label: 'Сеанс Telegram', pattern: /^[A-Za-z0-9+/=_-]{20,4000}$/, hint: '' },
  AUTO_REFRESH_TELEGRAM: { secret: false, service: 'telegram', label: 'Автообновление Telegram', pattern: /^(0|15|30|60|120|240|times)$/, hint: 'выкл' },
  SUGGEST_TELEGRAM_MINE: { secret: false, service: 'telegram', label: 'Предложения: мои обещания в Telegram', pattern: SUGGEST_PATTERN, hint: '60' },
  SUGGEST_TELEGRAM_INCOMING: { secret: false, service: 'telegram', label: 'Предложения: что обещали мне в Telegram', pattern: SUGGEST_PATTERN, hint: '60' },
  TELEGRAM_SYNC_SINCE: { secret: false, service: 'telegram', label: 'Загружать данные Telegram начиная с даты (пусто: без ограничения)', pattern: /^\d{4}-\d{2}-\d{2}$/, hint: 'ГГГГ-ММ-ДД' },
  TELEGRAM_CHATS: { secret: false, service: 'telegram', label: 'Чаты для поиска обещаний', pattern: /^-?\d{3,20}(\s*,\s*-?\d{3,20})*$/, hint: 'выберите из списка' },
  SHEETS_WEBHOOK_URL: { secret: false, service: 'sheets', label: 'Адрес веб-приложения Apps Script', pattern: /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/, hint: 'https://script.google.com/macros/s/.../exec' },
  BACKUP_PASSPHRASE: { secret: true, service: 'sheets', label: 'Пароль шифрования бэкапа на Google Диске (сохраните отдельно: без него бэкап не открыть)', pattern: /^\S.{10,199}$/, hint: 'не короче 12 символов' },
  SHEETS_WEBHOOK_TOKEN: { secret: true, service: 'sheets', label: 'Секрет из скрипта (SECRET)', pattern: /^[^\s]{16,200}$/, hint: '' },
} as const;

export type SettingKey = keyof typeof SETTING_DEFS;
export const SETTING_KEYS = Object.keys(SETTING_DEFS) as SettingKey[];
export const isSettingKey = (k: string): k is SettingKey => k in SETTING_DEFS;

// Таблица создаётся при первом обращении, чтобы не требовать ручной миграции
// (в проекте нет prisma/migrations). DDL совпадает с model UserSetting в schema.prisma.
let tableReady: Promise<void> | null = null;
function ensureTable(): Promise<void> {
  if (tableReady) return tableReady;
  const p: Promise<void> = prisma
    .$executeRawUnsafe(
      'CREATE TABLE IF NOT EXISTS "UserSetting" (' +
        '"userId" TEXT NOT NULL, "key" TEXT NOT NULL, "value" TEXT NOT NULL, ' +
        '"updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
        'CONSTRAINT "UserSetting_pkey" PRIMARY KEY ("userId","key"), ' +
        'CONSTRAINT "UserSetting_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE)'
    )
    .then(() => undefined)
    .catch((e: unknown) => {
      tableReady = null;
      throw e;
    });
  tableReady = p;
  return p;
}

// Короткий кэш, чтобы не читать базу и не расшифровывать на каждый вызов API.
const cache = new Map<string, { at: number; values: Partial<Record<SettingKey, string>> }>();
const TTL = 30_000;

export async function getUserSettings(userId: string): Promise<Partial<Record<SettingKey, string>>> {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < TTL) return hit.values;
  await ensureTable();
  const rows = await prisma.userSetting.findMany({ where: { userId } });
  const values: Partial<Record<SettingKey, string>> = {};
  for (const r of rows) {
    if (!isSettingKey(r.key)) continue;
    const v = SETTING_DEFS[r.key].secret ? decryptText(r.value) : r.value;
    if (v) values[r.key] = v;
  }
  cache.set(userId, { at: Date.now(), values });
  return values;
}

// value === null удаляет настройку (вернётся значение из окружения, если оно разрешено).
export async function saveUserSettings(userId: string, changes: Partial<Record<SettingKey, string | null>>): Promise<void> {
  await ensureTable();
  for (const [k, v] of Object.entries(changes)) {
    if (!isSettingKey(k)) continue;
    if (v === null || v === '') {
      await prisma.userSetting.deleteMany({ where: { userId, key: k } });
      continue;
    }
    const stored = SETTING_DEFS[k].secret ? encryptText(v) : v;
    await prisma.userSetting.upsert({
      where: { userId_key: { userId, key: k } },
      update: { value: stored },
      create: { userId, key: k, value: stored },
    });
  }
  cache.delete(userId);
}

export type SettingView = {
  key: SettingKey;
  label: string;
  service: string;
  secret: boolean;
  hint: string;
  set: boolean;
  source: 'user' | 'env' | null;
  preview: string; // для секрета: последние 4 символа, для обычной настройки: значение
};

export async function getSettingsOverview(userId: string, envFallback: (k: SettingKey) => string): Promise<SettingView[]> {
  const user = await getUserSettings(userId);
  return SETTING_KEYS.map((key) => {
    const def = SETTING_DEFS[key];
    const own = user[key];
    const env = own ? '' : envFallback(key);
    const val = own || env;
    return {
      key,
      label: def.label,
      service: def.service,
      secret: def.secret,
      hint: def.hint,
      set: Boolean(val),
      source: own ? 'user' : env ? 'env' : null,
      preview: !val ? '' : def.secret ? `••••${val.slice(-4)}` : val,
    };
  });
}
