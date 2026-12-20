// Обзор задач Jira за период: что было по всей истории комментариев, смена статуса, что дальше.
import { getJiraConfig, getOwnerNames } from '@/lib/config';
import { fetchWeeklyActivity } from '@/lib/jira';
import { readCache, writeCache } from '@/lib/jira-cache';
import { llmChatCompletion } from '@/lib/llm';
import { logError } from '@/lib/error-log';
import { personalize } from '@/lib/names';

const KIND = 'report';

export interface OverviewIssue { key: string; statusChange: string; activity: string; nextAction: string }
// fallback: модель не ответила, вместо пересказа последний комментарий.
export interface Overview { days: number; generatedAt: string; fallback: boolean; items: Record<string, OverviewIssue> }

// Прежний формат хранил задачи по проектам в sections; такие записи читаются, пока не сделан новый обзор.
export async function readOverview(userId: string): Promise<Overview | null> {
  const d = (await readCache<any>(userId, KIND))?.data;
  if (!d?.generatedAt) return null;
  const items = d.items ?? Object.fromEntries((d.sections ?? []).flatMap((s: any) => s.issues ?? []).map((i: any) => [i.key, i]));
  return { days: Number(d.days) || 7, generatedAt: d.generatedAt, fallback: !!d.fallback, items };
}

export async function generateOverview(userId: string, days: number): Promise<Overview> {
  const overview = await build(userId, days);
  await writeCache(userId, KIND, overview);
  return overview;
}

async function build(userId: string, days: number): Promise<Overview> {
  if (!(await getJiraConfig(userId))) throw new Error('Jira не настроена (раздел "Подключения")');
  const issues = await fetchWeeklyActivity(days, userId);
  const result = (items: OverviewIssue[], fallback = false): Overview =>
    ({ days, generatedAt: new Date().toISOString(), fallback, items: Object.fromEntries(items.map((i) => [i.key, i])) });
  if (issues.length === 0) return result([]);

  // Имена людей из данных Jira: по ним остальных сокращаем до «И.Фамилия», а владельца заменяем на «я».
  const peopleNames = [...new Set<string>(issues.flatMap((i: any) => [
    i.assignee, i.reporter,
    ...(i.recentComments ?? []).map((c: any) => c.author),
    ...(i.recentChanges ?? []).map((c: any) => c.author),
  ]).filter(Boolean))];
  const owner = await getOwnerNames(userId);
  const fix = (t: string) => personalize(t ?? '', peopleNames, owner.variants);

  // Prepare structured data for LLM — ALL comments per issue, not just the last
  const issueBlocks = issues.map((i: any) => {
    const statusChanges = (i.recentChanges ?? [])
      .flatMap((c: any) => (c.items ?? []).filter((it: any) => it.field === 'status'))
      .map((it: any) => `${it.from} → ${it.to}`)
      .join('; ');

    const allChanges = (i.recentChanges ?? [])
      .map((c: any) => {
        const items = (c.items ?? []).map((it: any) => `${it.field}: ${it.from || 'нет'} → ${it.to || 'нет'}`).join(', ');
        return `  [${c.date?.slice(0, 10)} ${c.author}] ${items}`;
      }).join('\n');

    const allComments = (i.recentComments ?? [])
      .map((c: any) => `  [${c.date?.slice(0, 10)} ${c.author}]: ${c.body}`)
      .join('\n');

    return [
      `=== ${i.key} | ${i.summary}`,
      `Статус: ${i.status} | Смена статуса: ${statusChanges || 'нет'} | Срок: ${i.duedate || 'нет'}`,
      allChanges ? `Изменения:\n${allChanges}` : 'Изменения: нет',
      allComments ? `Комментарии за период:\n${allComments}` : 'Комментарии: нет',
    ].join('\n');
  });

  // Send ALL issues in one LLM call — data is now per-issue blocks with full comment threads
  const known = new Set<string>(issues.map((i: any) => i.key));
  const all: OverviewIssue[] = [];

  // Split into chunks of ~7 issues (each block is large now with full comments)
  const chunkSize = 7;
  for (let i = 0; i < issueBlocks.length; i += chunkSize) {
    const chunk = issueBlocks.slice(i, i + chunkSize);
    const prompt = `Ты формируешь отчёт по задачам Jira за выбранный период. Ниже для каждой задачи — ВСЕ комментарии и изменения за период.

ПРАВИЛА:
1. Анализируй ВСЮ ХРОНОЛОГИЮ комментариев за период, не только последний. Итог должен отражать полную картину: что происходило, какие были этапы, чем закончилось.
2. Пиши утвердительным языком от первого лица множественного числа: "Провели...", "Обсудили...", "Запросили...", "Получили ответ...", "Согласовали...".
3. ЗАПРЕЩЕНЫ абстракции: "указано", "отмечено", "зафиксировано", "имеется". Пиши конкретные действия.
4. В activity включай ВСЕ существенные пункты из комментариев — не пропускай отдельные темы (юристы, канал связи, тестовый контур и т.д.).
5. nextAction — план дальнейших действий, который СЛЕДУЕТ из контекста комментариев:
   - Если кто-то написал "ожидаю информацию от X" и ответа от X в комментариях нет — пиши "Уточнить у X статус / запросить обратную связь".
   - Если обозначены конкретные следующие шаги — перечисли их.
   - Если из контекста ничего не следует — "Нет данных".

Для каждой задачи укажи:
- key: ключ задачи
- statusChange: смена статуса за период ("Переведена: X → Y") или "Без изменений"
- activity: итоговый статус за период по ВСЕМ комментариям (3-5 предложений утвердительным языком, перечисляя все существенные пункты)
- nextAction: конкретный план следующих шагов, вытекающий из комментариев

ИМЕНА: если действие совершил ${owner.primary || 'автор отчёта'}, пиши от первого лица («я»), а не по имени. Остальных людей пиши в виде «И.Фамилия» (например, «Т.Тажетдинов»), без полного имени.

Ответь строго в JSON:
{"issues":[{"key":"","statusChange":"","activity":"","nextAction":""}]}

Данные:
${chunk.join('\n\n')}`;

    const llmRes = await llmChatCompletion({
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.1,
      max_tokens: 12000,
      response_format: { type: 'json_object' },
    }, userId, 'report', 'reports');

    if (!llmRes.ok) {
      await logError(userId, 'jira/отчёт: LLM', `HTTP ${llmRes.status}`, await llmRes.text().catch(() => ''));
      // Модель не ответила: показываем данные Jira без пересказа.
      return result(fallbackIssues(issues), true);
    }

    const llmData = await llmRes.json();
    const content = llmData.choices?.[0]?.message?.content ?? '{}';
    try {
      const parsed = JSON.parse(content);
      for (const it of parsed.issues ?? []) {
        if (!known.has(it?.key)) continue; // модель может придумать ключ
        all.push({ key: it.key, statusChange: fix(it.statusChange), activity: fix(it.activity), nextAction: fix(it.nextAction) });
      }
    } catch {
      await logError(userId, 'jira/отчёт: LLM', 'Не удалось разобрать ответ модели', content.slice(0, 2000));
    }
  }

  return result(all);
}

function fallbackIssues(issues: any[]): OverviewIssue[] {
  return issues.map((i: any) => {
    const change = (i.recentChanges ?? [])
      .flatMap((c: any) => (c.items ?? []).filter((it: any) => it.field === 'status'))
      .map((it: any) => `Переведена: ${it.from} → ${it.to}`)
      .join('; ');
    const last = (i.recentComments ?? []).at(-1);
    return { key: i.key, statusChange: change || 'Без изменений', activity: last ? `${last.author}: ${last.body.slice(0, 200)}` : '', nextAction: '' };
  });
}
