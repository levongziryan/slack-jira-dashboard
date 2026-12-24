// Поиск обещаний в текстах Slack, Jira и Telegram. Единая точка для всех источников, промпт в lib/promise-prompt.ts.
import { prisma } from '@/lib/prisma';
import { llmChatCompletion, llmConfigured } from '@/lib/llm';
import { getOwnerNames, getPromiseDefinition } from '@/lib/config';
import { isSelfName } from '@/lib/names';
import { buildSystemPrompt, buildUserContent, type DetectItem, type DetectKind, type PromptSettings } from '@/lib/promise-prompt';
import { suggestOff, type SuggestLevels } from '@/lib/suggest-levels';

export type { DetectItem, DetectKind } from '@/lib/promise-prompt';
export type Detected = {
  direction: 'mine' | 'incoming';
  who: string;        // кто обещает (для incoming) или кому обещаю (для mine)
  action: string;
  condition: string;
  deadline: string;   // YYYY-MM-DD или пусто
  why: string;        // почему это обещание, показывается на карточке
  confidence: number;
  ask: boolean;       // мой вопрос или просьба: жду результата от другого человека
  soon: boolean;      // собираюсь сделать прямо сейчас: «сейчас гляну»
};

// Определение пользователя и его последние решения: принятые предложения и отклонённые как "Не обещание".
// Отклонённые без причины и "Не актуально" в примеры не попадают: это не ошибки модели.
export async function loadPromptSettings(userId: string): Promise<PromptSettings> {
  const auto = { OR: ['S-', 'SI-', 'J-', 'JI-', 'T-', 'TI-'].map((p) => ({ id: { startsWith: p } })) };
  const pick = (where: object, take: number) => prisma.promise.findMany({
    where: { userId, sourceText: { not: '' }, ...auto, ...where },
    orderBy: { updatedAt: 'desc' }, take, select: { sourceText: true },
  });
  const [definition, accepted, rejected] = await Promise.all([
    getPromiseDefinition(userId),
    pick({ status: { in: ['active', 'completed'] }, deleted: false }, 10),
    pick({ status: 'rejected', rejectReason: 'not_promise' }, 20),
  ]);
  const short = (xs: { sourceText: string }[]) => xs.map((x) => x.sourceText.slice(0, 250));
  return { definition, examples: { accepted: short(accepted), notPromise: short(rejected) } };
}

// Достаёт объект с обещаниями из ответа модели. Если JSON целиком невалиден (частая причина: двойные кавычки внутри текста),
// разбираем найденные объекты по одному, чтобы не терять корректные.
function parsePromises(raw: string): any[] {
  let t = raw.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  try {
    const p = JSON.parse(t.replace(/,(\s*[}\]])/g, '$1'));
    return Array.isArray(p?.promises) ? p.promises : [];
  } catch {
    const out: any[] = [];
    for (const m of t.matchAll(/\{[^{}]*"i"\s*:\s*\d+[^{}]*\}/g)) {
      try { out.push(JSON.parse(m[0].replace(/,(\s*\})/g, '$1'))); } catch { /* пропускаем битый объект */ }
    }
    if (out.length === 0 && !/"promises"\s*:\s*\[\s*\]/.test(t)) throw new Error('ответ модели не разобран как JSON');
    return out;
  }
}

const CHUNK = 10;

// Анализирует порциями по CHUNK текстов. okIdx - номера текстов, по которым получен корректный ответ:
// только их вызывающий код помечает проанализированными, остальные будут повторены при следующем обновлении.
// allLevels - порог уверенности для моих и входящих обещаний (null: направление выключено).
export async function detectPromises(
  items: DetectItem[],
  kind: DetectKind,
  userId: string,
  allLevels: SuggestLevels,
  settings?: PromptSettings, // по умолчанию из базы
): Promise<{ out: Record<number, Detected>; okIdx: Set<number>; error?: string }> {
  const out: Record<number, Detected> = {};
  const okIdx = new Set<number>();
  // В своих сообщениях Slack ищем только мои обещания, в чужих только входящие.
  const levels: SuggestLevels = kind === 'slack-incoming' || kind === 'slack-thread' ? { mine: null, incoming: allLevels.incoming }
    : kind === 'slack-mine' ? { mine: allLevels.mine, incoming: null }
    : allLevels;
  if (items.length === 0 || suggestOff(levels)) return { out, okIdx };
  if (!(await llmConfigured(userId))) return { out, okIdx, error: 'Ключ Anthropic не задан' };
  // Направление, если модель его не указала: в чужих сообщениях Slack это может быть только входящее.
  const implied = levels.mine === null ? 'incoming' : 'mine';
  const today = new Date().toISOString().slice(0, 10);
  const owner = await getOwnerNames(userId);
  const me = owner.primary || 'пользователь дашборда';
  const promptSettings = settings ?? await loadPromptSettings(userId);
  const system = buildSystemPrompt(kind, today, me, promptSettings);
  const errors: string[] = [];

  for (let from = 0; from < items.length; from += CHUNK) {
    const chunk = items.slice(from, from + CHUNK);
    const content = buildUserContent(chunk);
    let found: any[] | null = null;
    let lastErr = '';
    for (const maxTokens of [6000, 12000]) {
      try {
        const res = await llmChatCompletion({
          messages: [{ role: 'system', content: system }, { role: 'user', content }],
          max_tokens: maxTokens,
          response_format: { type: 'json_object' },
        }, userId, 'promises');
        const data: any = await res.json();
        if (!res.ok) { lastErr = `HTTP ${res.status}: ${String(data?.error?.message ?? '').slice(0, 200)}`; break; }
        const raw = String(data?.choices?.[0]?.message?.content ?? '');
        if (!raw.trim()) { lastErr = 'пустой ответ модели'; continue; }
        found = parsePromises(raw);
        break;
      } catch (e: any) {
        lastErr = `${e?.name ?? 'Error'}: ${String(e?.message ?? e).slice(0, 200)}`;
      }
    }
    if (found === null) { errors.push(lastErr); continue; }
    // Модель отвечает по каждому номеру. Сообщение без ответа не помечаем, оно уйдёт на анализ снова.
    const answered = new Set(found.map((p) => p?.i));
    chunk.forEach((m) => { if (answered.has(m.i)) okIdx.add(m.i); });
    for (const p of found) {
      if (typeof p?.i !== 'number' || p.promise === false || !p?.action) continue;
      const item = chunk.find((m) => m.i === p.i);
      if (!item) continue;
      const direction: Detected['direction'] = p.direction === 'incoming' || p.direction === 'mine' ? p.direction : implied;
      // Обещать может только автор текста: чужой текст не бывает моим обещанием, и наоборот.
      if (kind === 'jira' || kind === 'telegram') {
        const byMe = item.author === me || isSelfName(item.author, owner.variants);
        if (item.author && byMe !== (direction === 'mine')) continue;
      }
      const min = levels[direction];
      if (min === null || Number(p.confidence ?? 0) < min) continue;
      out[p.i] = {
        direction,
        who: String(p.who ?? ''),
        action: String(p.action),
        condition: String(p.condition ?? ''),
        deadline: /^\d{4}-\d{2}-\d{2}$/.test(p.deadline ?? '') ? p.deadline : '',
        why: String(p.why ?? '').slice(0, 300),
        confidence: Number(p.confidence ?? 0),
        ask: direction === 'mine' && p.ask === true,
        soon: direction === 'mine' && p.ask !== true && p.soon === true,
      };
    }
  }
  // Ошибка только если не удалось ни одной порции, иначе частичный результат
  return { out, okIdx, error: okIdx.size === 0 && errors.length ? errors[0] : undefined };
}
