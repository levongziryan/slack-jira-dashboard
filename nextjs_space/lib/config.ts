// Единая точка получения учётных данных и настроек интеграций (Slack, Jira, LLM).
// Порядок: настройки пользователя из базы (вводятся в интерфейсе, хранятся зашифрованными),
// затем переменные окружения. Для SaaS задайте ALLOW_ENV_CREDENTIALS=false, чтобы
// окружение сервера никогда не подставлялось пользователям.
// Если userId не передан (например, публичная ссылка без сессии), используется владелец:
// самый ранний пользователь. После появления userId в данных (мультитенантность) это уберём.
import { prisma } from '@/lib/prisma';
import { SETTING_DEFS, getUserSettings, type SettingKey } from '@/lib/settings';
import { parseSuggestLevel, type SuggestLevels } from '@/lib/suggest-levels';
import { parseStopWords } from '@/lib/stopwords';

export type JiraConfig = { baseUrl: string; pat: string; tasksProjects: string[]; reportProjects: string[] };

// "abc, XYZ" -> ['ABC','XYZ'] без дублей
export function parseProjectKeys(v: string): string[] {
  return [...new Set(v.split(',').map((x) => x.trim().toUpperCase()).filter((x) => /^[A-Z][A-Z0-9_]{1,19}$/.test(x)))];
}
export type LlmConfig = { apiKey: string; model: string };

// Пробелы и переводы строк при копировании токена - частая причина "invalid_auth".
const env = (key: string): string => (process.env[key] ?? '').trim();

export const envFallbackAllowed = () => process.env.ALLOW_ENV_CREDENTIALS !== 'false';
export const envValue = (key: SettingKey): string => (envFallbackAllowed() ? env(key) : '');

export async function ownerId(): Promise<string | null> {
  const u = await prisma.user.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } });
  return u?.id ?? null;
}

async function value(userId: string | undefined, key: SettingKey): Promise<string> {
  const uid = userId ?? (await ownerId());
  if (uid) {
    try {
      const own = (await getUserSettings(uid))[key];
      if (own) return own.trim();
    } catch (e: any) {
      console.error('[config] не удалось прочитать настройки:', e?.message ?? e);
    }
  }
  return envValue(key);
}

export async function getSlackToken(userId?: string): Promise<string | null> {
  return (await value(userId, 'SLACK_USER_TOKEN')) || null;
}

// ID каналов Slack, которые нужно загружать и отслеживать. Пустой список: все каналы.
export async function getSlackChannels(userId?: string): Promise<string[]> {
  const v = await value(userId, 'SLACK_CHANNELS');
  return [...new Set(v.split(',').map((x) => x.trim().toUpperCase()).filter((x) => /^[CGDM][A-Z0-9]{6,}$/.test(x)))];
}

export async function getJiraConfig(userId?: string): Promise<JiraConfig | null> {
  const baseUrl = (await value(userId, 'JIRA_BASE_URL')).replace(/\/+$/, '');
  const pat = await value(userId, 'JIRA_PAT');
  if (!baseUrl || !pat) return null;
  return {
    baseUrl,
    pat,
    tasksProjects: parseProjectKeys(await value(userId, 'JIRA_TASKS_PROJECTS')),
    reportProjects: parseProjectKeys(await value(userId, 'JIRA_REPORT_PROJECTS')),
  };
}

// purpose 'reports': статусы задач и недельный отчёт, своя модель (LLM_MODEL_REPORTS);
// без неё используется общая модель LLM_MODEL.
export async function getLlmConfig(userId?: string, purpose: 'default' | 'reports' = 'default'): Promise<LlmConfig | null> {
  const apiKey = await value(userId, 'ANTHROPIC_API_KEY');
  if (!apiKey) return null;
  const base = (await value(userId, 'LLM_MODEL')) || 'claude-haiku-5-5';
  const reports = purpose === 'reports' ? await value(userId, 'LLM_MODEL_REPORTS') : '';
  return { apiKey, model: reports || base };
}

// Секрет для подписи ссылок. В production без NEXTAUTH_SECRET подпись была бы подделываемой.
export function appSecret(): string {
  const s = env('NEXTAUTH_SECRET');
  if (s) return s;
  if (process.env.NODE_ENV === 'production') throw new Error('NEXTAUTH_SECRET не задан');
  return 'dev-only-secret';
}

export function appBaseUrl(): string {
  return (env('NEXTAUTH_URL') || 'http://localhost:3000').replace(/\/+$/, '');
}

// Веб-приложение Apps Script, которое записывает отчёт в Google Таблицу.
export async function getSheetsConfig(userId?: string): Promise<{ url: string; token: string } | null> {
  const url = await value(userId, 'SHEETS_WEBHOOK_URL');
  const token = await value(userId, 'SHEETS_WEBHOOK_TOKEN');
  return url && token ? { url, token } : null;
}

// Дата начала загрузки данных из подключённой системы. Данные раньше этой даты не загружаются,
// уже загруженные остаются. null: ограничения нет.
export async function getSyncSince(service: 'slack' | 'jira' | 'telegram', userId?: string): Promise<Date | null> {
  const key = service === 'slack' ? 'SLACK_SYNC_SINCE' : service === 'jira' ? 'JIRA_SYNC_SINCE' : 'TELEGRAM_SYNC_SINCE';
  const v = await value(userId, key);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Имя владельца дашборда для промптов и замены на «я»: варианты написания из настройки OWNER_NAME
// (через запятую, первый основной), иначе имя учётной записи. Ничего не зашито в код.
export async function getOwnerNames(userId?: string): Promise<{ primary: string; variants: string[] }> {
  let raw = await value(userId, 'OWNER_NAME');
  if (!raw) {
    const uid = userId ?? (await ownerId());
    if (uid) raw = (await prisma.user.findUnique({ where: { id: uid }, select: { name: true } }))?.name ?? '';
  }
  const variants = [...new Set(raw.split(',').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean))];
  return { primary: variants[0] ?? '', variants };
}

// "Что для меня обещание": уточнение пользователя для модели.
export async function getPromiseDefinition(userId?: string): Promise<string> {
  return value(userId, 'PROMISE_DEFINITION');
}

// Какие обещания предлагать из источника и с какой уверенностью модели.
export async function getSuggestLevels(source: 'slack' | 'jira' | 'telegram', userId?: string): Promise<SuggestLevels> {
  const src = source.toUpperCase() as 'SLACK' | 'JIRA' | 'TELEGRAM';
  const level = async (key: SettingKey) => parseSuggestLevel(await value(userId, key), SETTING_DEFS[key].hint);
  return { mine: await level(`SUGGEST_${src}_MINE`), incoming: await level(`SUGGEST_${src}_INCOMING`) };
}

// Стоп-слова для мониторинга ожиданий в Slack (нижний регистр).
export async function getStopWords(userId?: string): Promise<string[]> {
  return parseStopWords(await value(userId, 'SLACK_STOP_WORDS'));
}

// Значение колонки «рынок» в отчёте Google-таблицы; пусто: колонка остаётся пустой.
export const getSheetsMarket = (userId?: string): Promise<string> => value(userId, 'SHEETS_MARKET');
